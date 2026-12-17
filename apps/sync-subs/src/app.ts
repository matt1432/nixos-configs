import {
    type ChildProcessWithoutNullStreams,
    spawn,
    spawnSync,
} from 'child_process';
import { createHash } from 'crypto';
import {
    constants,
    copyFileSync,
    type Dirent,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'fs';
import { basename, dirname, join } from 'path';
import { createInterface } from 'readline';
import { parseArgs } from 'util';

/**
 * Keeps the srt files of a media library synced to the audio of their video.
 *
 * sync-subs backup --state FILE DIR...
 * Saves an untouched copy of every new or replaced srt file as `<srt>.bak`.
 * Run it before anything else modifies the subtitles.
 *
 * sync-subs sync --state FILE [--limit N] [--transcribe-only] DIR...
 * Transcribes the audio of the videos with whisper and syncs their subtitles
 * to the transcript. A subtitle only gets synced again when it or its video changes.
 * Subtitles are only synced to an audio track in their language: translated subs
 * share too few words with the audio to be timed precisely, so they're skipped.
 * With --transcribe-only, only the transcripts get cached and no srt file is
 * touched, e.g. to get ahead while the files can't be changed.
 *
 * Logs go to stderr. Subtitles that couldn't be synced are reported on stdout:
 * FAILED<TAB><srt path><TAB><reason>    something went wrong, e.g. the transcription
 * REJECTED<TAB><srt path><TAB><reason>  the sync couldn't be trusted so the srt wasn't changed
 * MISLABELED<TAB><srt path><TAB><reason> the srt isn't in the language of its name
 */

const USAGE = [
    'Usage: sync-subs backup --state FILE DIR...',
    '       sync-subs sync --state FILE [--limit N] [--transcribe-only] DIR...',
].join('\n');

const VIDEO_EXTENSIONS = ['mkv', 'mp4', 'avi'];
const TMP_NAME = '.sync-subs.tmp.srt';
const BAK_EXTENSION = '.bak';
const STATE_VERSION = 2;

// Exit code of the helper when the GPU can't be used
const EXIT_TEMPFAIL = 75;

// The helper can be quite verbose
const MAX_LOG_BYTES = 67_108_864; // 64 MiB
const LOG_TAIL_LINES = 5;
const PERCENT = 100;

// Videos planned ahead of the one being synced, so the helper can decode their audio in advance
const PLAN_AHEAD = 2;

/**
 * When a sync is good enough to keep, based on tests with real pairs and with
 * subs paired with the wrong episode or video: a wrong episode gets cut in many
 * short segments that each match a few random words, which get merged back into
 * their neighbors, and few of its cues match what is said around them.
 */
const MAX_MERGED_SHARE = 0.3;
const MIN_WINDOW_CUES = 10;
// Most cues share rare words with what is said around them.
// Real pairs were at 65% or more and wrong episodes at 42% or less.
const MIN_ANCHORED_ALL = 0.55;
// Except in parts whisper can't hear well, e.g. songs or action scenes, which
// are fine as long as they keep the offset of the cues next to them
const MIN_ANCHORED = 0.5;
/**
 * Languages in the names of srt files -> tags used by audio streams. Only ones
 * written with the latin alphabet since cues are matched on their a-z words.
 */
const LANGUAGES: Record<string, string[]> = {
    de: ['ger', 'deu'],
    en: ['eng'],
    es: ['spa'],
    fr: ['fre', 'fra'],
    it: ['ita'],
    pt: ['por'],
};

// Tags of audio tracks whose language isn't known, whisper detects it
const UNTAGGED = ['', 'und'];

/**
 * Common short words of each language, to tell which one a subtitle is in.
 * Words shared by many of them (e.g. 'la', 'de') are left out.
 */
const COMMON_WORDS: Record<string, Set<string>> = {
    de: new Set(
        'der die das und ich nicht du ist es sie wir ein eine zu mit was den ja mir auf'.split(
            ' ',
        ),
    ),
    en: new Set(
        'the and you to of is that it what this me my your we don have not be are was with for'.split(
            ' ',
        ),
    ),
    es: new Set(
        'el que y no es en los por un una lo se me qué mi con para está eso'.split(
            ' ',
        ),
    ),
    fr: new Set(
        'le les et vous est je tu pas un une ce il ne des du mais qui on nous moi ça'.split(
            ' ',
        ),
    ),
    it: new Set(
        'il che di non è un per sono mi ho ma cosa lo ti questo una gli del'.split(
            ' ',
        ),
    ),
    pt: new Set(
        'o que não de e é um você uma eu se os para com isso está do da me'.split(
            ' ',
        ),
    ),
};
// Out of 3,000 srt files of the library, only a French one named English was flagged
const MIN_WORDS_TO_GUESS = 100;
const MIN_COMMON_SHARE = 0.2;

interface SubState {
    /** why syncing failed for this exact srt and video */
    failed?: string;
    /** sha256 of the srt as we last left it */
    srt: string;
    /** fingerprint of the video */
    video: string;
}

interface TranscriptState {
    /** audio index -> transcript file */
    tracks: Record<string, string>;
    /** fingerprint of the video */
    video: string;
}

interface State {
    subs: Record<string, SubState>;
    transcripts: Record<string, TranscriptState>;
    version: number;
}

interface Report {
    cues: number;
    error?: string;
    segments?: { cues: number; from: string; offset: number }[];
    merged_cues: number;
    snapped_cues?: number;
    split_cues?: number;
    windows: {
        anchored: number;
        cues: number;
        from: string;
        speech: number;
        steady: boolean;
    }[];
}

interface AudioTrack {
    index: number;
    language?: string;
}

interface TranscribeJob {
    index: number;
    lang: string;
    out: string;
    video: string;
}

/** A video whose transcriptions were queued, ready to be synced */
interface PlannedVideo {
    /** whether the video has no audio track at all */
    noAudio: boolean;
    /** the audio tracks that weren't transcribed yet */
    fresh: Set<number>;
    subs: {
        srt: string;
        /** the audio track in the language of the srt, if there is one */
        track?: AudioTrack;
        /** whether the track has no language tag, so whisper has to tell */
        untagged: boolean;
        /** the language the srt is actually in, when it isn't the one in its name */
        wrongLanguage?: string;
    }[];
    /** audio index -> path of the transcript, or undefined if it failed */
    transcripts: Map<number, Promise<string | undefined>>;
    video: string;
    videoFp: string;
}

/** Why a sync didn't happen: failed for errors, rejected when it couldn't be trusted */
type SyncProblem =
    | { kind: 'FAILED' | 'MISLABELED' | 'REJECTED' | 'SKIPPED'; reason: string }
    | undefined;

const PROBLEM_LABELS = {
    FAILED: 'Failed',
    MISLABELED: 'Mislabeled',
    REJECTED: 'Rejected',
    // Nothing to fix so they aren't reported
    SKIPPED: 'Skipped',
};

/** Thrown when the GPU can't be used, the rest of the run is skipped */
class GpuUnavailableError extends Error {}

/**
 * Keeps the helper's transcribe running for the whole run so the model only gets
 * loaded once. Jobs are sent ahead of time so it can decode their audio while the
 * GPU works on the current one. Results come back in the order of the jobs.
 */
class Transcriber {
    private child?: ChildProcessWithoutNullStreams;
    private pending: {
        job: TranscribeJob;
        reject: (e: Error) => void;
        resolve: (ok: boolean) => void;
    }[] = [];

    private stderr: string[] = [];

    /**
     * @param job the audio track to transcribe and where to write its transcript
     * @returns whether it worked
     */
    request(job: TranscribeJob): Promise<boolean> {
        const done = new Promise<boolean>((resolve, reject) => {
            this.pending.push({ job, reject, resolve });
        });

        // Jobs queued ahead get rejected together when the GPU is unavailable,
        // which isn't an error until something waits on them
        done.catch(() => undefined);
        this.start().stdin.write(`${JSON.stringify(job)}\n`);

        return done;
    }

    /** Waits for the helper to exit once every job is done. */
    async close(): Promise<void> {
        const { child } = this;

        if (!child) {
            return;
        }

        const exited = new Promise((resolve) => child.once('close', resolve));

        child.stdin.end();
        await exited;
    }

    /** Stops the helper without waiting for its jobs. */
    kill(): void {
        this.pending = [];
        this.child?.kill();
    }

    private start(): ChildProcessWithoutNullStreams {
        if (this.child) {
            return this.child;
        }

        const child = spawn('sync-subs-helper', ['transcribe'], {
            stdio: ['pipe', 'pipe', 'pipe'],
        });

        this.child = child;
        this.stderr = [];

        // Handled by the close event, e.g. writing a job after the helper crashed
        child.on('error', () => undefined);
        child.stdin.on('error', () => undefined);

        createInterface({ input: child.stderr }).on('line', (line) => {
            this.stderr = [...this.stderr, line].slice(-LOG_TAIL_LINES);
        });
        createInterface({ input: child.stdout }).on('line', (line) => {
            this.onResult(line);
        });
        child.on('close', (code) => {
            this.onExit(child, code);
        });

        return child;
    }

    private onResult(line: string): void {
        let result: { error?: string; out?: string };

        try {
            result = JSON.parse(line) as typeof result;
        }
        catch {
            console.error(`      Unexpected output of the helper: ${line}`);

            return;
        }

        const next = this.pending.at(0);

        if (!next || result.out !== next.job.out) {
            console.error(`      Unexpected output of the helper: ${line}`);

            return;
        }

        this.pending.shift();

        if (result.error) {
            console.error(`      ${result.error}`);
        }
        next.resolve(!result.error);
    }

    private onExit(
        child: ChildProcessWithoutNullStreams,
        code: number | null,
    ): void {
        if (child !== this.child) {
            return;
        }
        this.child = undefined;

        if (this.pending.length === 0) {
            return;
        }

        console.error(this.stderr.map((line) => `      ${line}`).join('\n'));

        const [current, ...rest] = this.pending;

        if (code === EXIT_TEMPFAIL) {
            this.pending = [];
            [current, ...rest].forEach(({ reject }) => {
                reject(new GpuUnavailableError());
            });

            return;
        }

        // It crashed on the current job, start over with the next ones
        this.pending = [];
        current.resolve(false);
        rest.forEach(({ job, reject, resolve }) => {
            this.pending.push({ job, reject, resolve });
            this.start().stdin.write(`${JSON.stringify(job)}\n`);
        });
    }
}

const {
    positionals: [command, ...dirs],
    values: args,
} = parseArgs({
    allowPositionals: true,
    options: {
        limit: { default: '0', type: 'string' },
        'transcribe-only': { default: false, type: 'boolean' },
        state: { type: 'string' },
    },
});

const statePath = args.state ?? '';
const transcriptsDir = join(dirname(statePath), 'transcripts');
const limit = Number(args.limit);
const transcribeOnly = args['transcribe-only'];

/**
 * @param path the file to hash
 * @returns the sha256 of the file
 */
const hashFile = (path: string): string =>
    createHash('sha256').update(readFileSync(path)).digest('hex');

/**
 * Hashing the video would take way too long so only its size and mtime are used.
 *
 * @param video the path of the video file
 * @returns a string that changes when the video changes
 */
const videoFingerprint = (video: string): string => {
    const { mtimeMs, size } = statSync(video);

    return `${size}:${Math.floor(mtimeMs / 1000)}`;
};

/**
 * Reads the state file. An old or missing one starts from scratch.
 *
 * @returns the state
 */
const readState = (): State => {
    if (existsSync(statePath)) {
        const state = JSON.parse(readFileSync(statePath, 'utf8')) as State;

        if (state.version === STATE_VERSION) {
            return state;
        }
    }

    return { subs: {}, transcripts: {}, version: STATE_VERSION };
};

/**
 * Atomically writes the state file so a crash can't corrupt it.
 *
 * @param state the state to save
 */
const writeState = (state: State): void => {
    const tmp = `${statePath}.tmp`;

    writeFileSync(tmp, JSON.stringify(state, null, 2));
    renameSync(tmp, statePath);
};

/**
 * Recursively finds files in a directory. Directories that can't be read are skipped.
 *
 * @param dir    the directory to search
 * @param suffix the end of the names of the files to find
 * @returns the paths of the files
 */
const findFiles = (dir: string, suffix: string): string[] => {
    let entries: Dirent[];

    try {
        entries = readdirSync(dir, { withFileTypes: true });
    }
    catch (e: unknown) {
        console.error(`Couldn't read ${dir}:`, e);

        return [];
    }

    return entries.flatMap((entry) => {
        const path = join(dir, entry.name);

        if (entry.isDirectory()) {
            return findFiles(path, suffix);
        }

        return entry.isFile() &&
            entry.name.endsWith(suffix) &&
            entry.name !== TMP_NAME
            ? [path]
            : [];
    });
};

/**
 * Gets the part of a subtitle file name that follows its video's name,
 * e.g. '.forced.en.srt', to keep logs short.
 *
 * @param srt   the path of the subtitle file
 * @param video the path of its video file
 * @returns the suffix of the subtitle file
 */
const subLabel = (srt: string, video: string): string => {
    const stem = basename(video).replace(/\.[^.]*$/, '');

    return basename(srt).slice(stem.length);
};

/**
 * Finds the video of a subtitle file by stripping its suffixes one by one,
 * e.g. 'Ep.forced.en.sdh.srt' -> 'Ep.forced.en.sdh' -> ... -> 'Ep.mkv'
 *
 * @param srt the path of the subtitle file
 * @returns the path of the video file, if there is one
 */
const findVideo = (srt: string): string | undefined => {
    const dir = dirname(srt);
    const parts = basename(srt).split('.').slice(0, -1);

    while (parts.length > 1) {
        parts.pop();

        const video = VIDEO_EXTENSIONS.map((ext) =>
            join(dir, `${parts.join('.')}.${ext}`),
        ).find((path) => existsSync(path));

        if (video) {
            return video;
        }
    }

    return undefined;
};

/**
 * @param srt   the path of the subtitle file
 * @param video the path of its video file
 * @returns the language of the subtitle file from its name, e.g. 'en'
 */
const subLanguage = (srt: string, video: string): string | undefined => {
    const videoBase = basename(video).replace(/\.[^.]*$/, '');

    return basename(srt)
        .slice(videoBase.length)
        .split('.')
        .find((part) => part in LANGUAGES);
};

/**
 * @param tag the language tag of an audio stream, e.g. 'fre'
 * @returns its short version for whisper, e.g. 'fr'
 */
const shortLanguage = (tag?: string): string | undefined =>
    Object.entries(LANGUAGES).find(([, tags]) => tags.includes(tag ?? ''))?.[0];

/**
 * @param video the path of the video file
 * @returns the audio tracks of the video, in order
 */
const audioTracks = (video: string): AudioTrack[] => {
    const result = spawnSync(
        'ffprobe',
        [
            '-v',
            'error',
            '-select_streams',
            'a',
            '-show_entries',
            'stream_tags=language',
            '-of',
            'json',
            video,
        ],
        { encoding: 'utf8' },
    );

    if (result.status !== 0) {
        return [];
    }

    const { streams } = JSON.parse(result.stdout) as {
        streams: { tags?: { language?: string } }[];
    };

    return streams.map((s, index) => ({ index, language: s.tags?.language }));
};

/**
 * Runs the python helper.
 *
 * @param helperArgs the arguments to pass
 * @returns the exit status and stdout of the helper
 */
const helper = (
    helperArgs: string[],
): { status: number | null; stdout: string } => {
    const result = spawnSync('sync-subs-helper', helperArgs, {
        encoding: 'utf8',
        maxBuffer: MAX_LOG_BYTES,
        stdio: ['ignore', 'pipe', 'pipe'],
    });

    if (result.status !== 0) {
        console.error(
            result.stderr
                .trim()
                .split('\n')
                .slice(-LOG_TAIL_LINES)
                .map((line) => `      ${line}`)
                .join('\n'),
        );
    }

    if (result.status === EXIT_TEMPFAIL) {
        throw new GpuUnavailableError();
    }

    return { status: result.status, stdout: result.stdout };
};

/**
 * Gets the transcript of an audio track, from the cache when the video didn't
 * change or else by queuing its transcription.
 *
 * @param entry       the cached transcripts of the video
 * @param transcriber the helper doing the transcriptions
 * @param video       the path of the video file
 * @param track       the audio track to transcribe
 * @returns the path of the transcript, or undefined if it failed
 */
const getTranscript = async (
    entry: TranscriptState,
    transcriber: Transcriber,
    video: string,
    track: AudioTrack,
): Promise<string | undefined> => {
    const existing = entry.tracks[track.index];

    if (existing && existsSync(existing)) {
        return existing;
    }

    const name = createHash('sha256')
        .update(`${video}:${track.index}`)
        .digest('hex');
    const file = join(transcriptsDir, `${name}.json`);

    const ok = await transcriber.request({
        index: track.index,
        lang: shortLanguage(track.language) ?? 'auto',
        out: file,
        video,
    });

    if (!ok) {
        return undefined;
    }

    entry.tracks[track.index] = file;

    return file;
};

/**
 * @param share a number between 0 and 1
 * @returns the share as a percentage
 */
const percent = (share: number): string => `${Math.round(share * PERCENT)}%`;

/**
 * Decides whether a sync can be trusted.
 *
 * @param report the report of the helper
 * @returns why the sync can't be trusted, or undefined if it can
 */
const rejectReason = (report: Report): string | undefined => {
    if (report.error) {
        return report.error;
    }

    const mergedShare = report.merged_cues / report.cues;

    if (mergedShare > MAX_MERGED_SHARE) {
        return `${percent(mergedShare)} of the cues don't match the rest, wrong episode?`;
    }

    const cues = report.windows.reduce((sum, w) => sum + w.cues, 0);
    const anchored =
        report.windows.reduce((sum, w) => sum + w.anchored * w.cues, 0) /
        Math.max(cues, 1);

    if (anchored < MIN_ANCHORED_ALL) {
        return `only ${percent(anchored)} of the cues match the audio, wrong episode?`;
    }

    const bad = report.windows.find(
        (w) =>
            w.cues >= MIN_WINDOW_CUES && w.anchored < MIN_ANCHORED && !w.steady,
    );

    return bad
        ? `only ${percent(bad.anchored)} of the cues match the audio after ${bad.from}`
        : undefined;
};

/**
 * Syncs a subtitle file in place, unless the result can't be trusted.
 *
 * @param srt        the path of the subtitle file
 * @param transcript the path of the transcript to sync to
 * @returns why it didn't happen, or undefined if it worked
 */
const syncSub = (srt: string, transcript: string): SyncProblem => {
    const tmp = join(dirname(srt), TMP_NAME);

    try {
        const { status, stdout } = helper(['sync', srt, transcript, tmp]);

        if (status !== 0) {
            return {
                kind: 'FAILED',
                reason: 'the helper crashed, see the logs',
            };
        }

        const report = JSON.parse(stdout) as Report;
        const reason = rejectReason(report);

        console.error(
            `    ${reason ? 'Rejected' : 'Synced'}: ` +
                `${report.segments?.length ?? 0} segment(s), ` +
                `${report.snapped_cues ?? 0} cue(s) snapped, ` +
                `${report.split_cues ?? 0} split`,
        );

        if (reason) {
            return { kind: 'REJECTED', reason };
        }

        // Overwrite in place to keep the owner and permissions of the srt
        writeFileSync(srt, readFileSync(tmp));

        return undefined;
    }
    finally {
        rmSync(tmp, { force: true });
    }
};

/**
 * Saves an untouched copy of every srt file that is new or that was replaced
 * since we last saw it, e.g. by bazarr.
 *
 * @param state the state, which knows what the srt files looked like
 */
const backup = (state: State): void => {
    let count = 0;

    for (const srt of dirs.flatMap((dir) => findFiles(dir, '.srt'))) {
        const bak = `${srt}${BAK_EXTENSION}`;
        const known = state.subs[srt];

        if (!existsSync(bak)) {
            copyFileSync(srt, bak, constants.COPYFILE_EXCL);
            count++;
        }
        else if (known && hashFile(srt) !== known.srt) {
            copyFileSync(srt, bak);
            count++;
        }
    }

    // Copies of subtitles whose video is gone aren't useful anymore
    const baks = dirs.flatMap((dir) => findFiles(dir, `.srt${BAK_EXTENSION}`));

    for (const bak of baks) {
        if (!findVideo(bak.slice(0, -BAK_EXTENSION.length))) {
            console.error(`Removing ${bak} since its video is gone`);
            rmSync(bak);
        }
    }

    console.error(`Saved a copy of ${count} subtitle file(s)`);
};

/**
 * Guesses the language of a subtitle file from its most common words.
 *
 * @param srt   the path of the subtitle file
 * @param label the language in its name, e.g. 'en'
 * @returns the language it is in, if it clearly isn't the one in its name
 */
const wrongLanguage = (srt: string, label?: string): string | undefined => {
    if (!label || !(label in COMMON_WORDS)) {
        return undefined;
    }

    const words =
        readFileSync(srt, 'utf8')
            .replace(/<[^>]+>|\{[^}]*\}|\d+:\d+:\d+[,.]\d+|-->/g, ' ')
            .toLowerCase()
            .match(/\p{L}+/gu) ?? [];

    if (words.length < MIN_WORDS_TO_GUESS) {
        return undefined;
    }

    const share = (lang: string): number =>
        words.filter((w) => COMMON_WORDS[lang].has(w)).length / words.length;
    const [best] = Object.keys(COMMON_WORDS)
        .map((lang) => [lang, share(lang)] as const)
        .sort((a, b) => b[1] - a[1]);

    return best[0] !== label &&
        best[1] >= MIN_COMMON_SHARE &&
        share(label) < best[1] / 2
        ? best[0]
        : undefined;
};

/**
 * Picks the audio track to sync a subtitle file to: the one in the language
 * of the subs, or else the first one without a language tag, whose language
 * whisper detects.
 *
 * @param srt    the path of the subtitle file
 * @param video  the path of its video file
 * @param tracks the audio tracks of the video
 * @returns the track, if there is one that can be in the language of the subs
 */
const pickTrack = (
    srt: string,
    video: string,
    tracks: AudioTrack[],
): { track?: AudioTrack; untagged: boolean } => {
    const lang = subLanguage(srt, video);

    if (!lang) {
        return { untagged: false };
    }

    const same = tracks.find((t) => LANGUAGES[lang].includes(t.language ?? ''));

    if (same) {
        return { track: same, untagged: false };
    }

    const untagged = tracks.find((t) => UNTAGGED.includes(t.language ?? ''));

    return { track: untagged, untagged: Boolean(untagged) };
};

/**
 * Probes a video and queues the transcriptions its subtitles need.
 *
 * @param state       the state, which keeps track of the cached transcripts
 * @param transcriber the helper doing the transcriptions
 * @param video       the path of the video file
 * @param allSubs     the paths of its subtitle files to sync
 * @returns the video, ready to be synced once its transcripts are done, or
 *          undefined if it or all its subtitles were deleted since the scan
 */
const planVideo = (
    state: State,
    transcriber: Transcriber,
    video: string,
    allSubs: string[],
): PlannedVideo | undefined => {
    // Going through the library takes days, files can be replaced in the meantime
    const subs = allSubs.filter((srt) => existsSync(srt));

    if (!existsSync(video) || subs.length === 0) {
        return undefined;
    }

    const tracks = audioTracks(video);
    const videoFp = videoFingerprint(video);
    const cached = state.transcripts[video];

    if (cached?.video !== videoFp) {
        Object.values(cached?.tracks ?? {}).forEach((file) => {
            rmSync(file, { force: true });
        });
        state.transcripts[video] = { tracks: {}, video: videoFp };
    }

    const entry = state.transcripts[video];
    const planned: PlannedVideo = {
        fresh: new Set(),
        noAudio: tracks.length === 0,
        subs: subs.map((srt) => ({
            srt,
            ...pickTrack(srt, video, tracks),
            wrongLanguage: wrongLanguage(srt, subLanguage(srt, video)),
        })),
        transcripts: new Map(),
        video,
        videoFp,
    };

    for (const { track, wrongLanguage: other } of planned.subs) {
        if (!track || other || planned.transcripts.has(track.index)) {
            continue;
        }

        const existing = entry.tracks[track.index];

        if (!existing || !existsSync(existing)) {
            planned.fresh.add(track.index);
        }
        planned.transcripts.set(
            track.index,
            getTranscript(entry, transcriber, video, track),
        );
    }

    return planned;
};

/**
 * Checks that an untagged audio track turned out to be in the language of the subs.
 *
 * @param srt        the path of the subtitle file
 * @param video      the path of its video file
 * @param transcript the path of the transcript of the track
 * @param untagged   whether the track has no language tag
 * @returns why the subs can't be synced to it, if they can't
 */
const untaggedProblem = (
    srt: string,
    video: string,
    transcript: string,
    untagged: boolean,
): SyncProblem => {
    if (!untagged) {
        return undefined;
    }

    const { language } = JSON.parse(readFileSync(transcript, 'utf8')) as {
        language: string;
    };

    return language === subLanguage(srt, video)
        ? undefined
        : { kind: 'SKIPPED', reason: `its untagged audio is in ${language}` };
};

/**
 * Syncs the subtitles of a video once its transcripts are done.
 *
 * @param state   the state, which remembers what happened to each subtitle
 * @param planned the video and its subtitles
 */
const syncVideo = async (
    state: State,
    planned: PlannedVideo,
): Promise<void> => {
    const { fresh, noAudio, subs, transcripts, video, videoFp } = planned;

    console.error(`\n${video}`);

    for (const { srt, track, untagged, wrongLanguage: other } of subs) {
        console.error(`  Syncing ${subLabel(srt, video)}`);

        let problem: SyncProblem;

        if (other) {
            problem = {
                kind: 'MISLABELED',
                reason: `its words are in ${other}, not ${subLanguage(srt, video)}`,
            };
        }
        else if (noAudio) {
            problem = { kind: 'FAILED', reason: 'no audio track' };
        }
        else if (!track) {
            problem = {
                kind: 'SKIPPED',
                reason: 'no audio track in its language',
            };
        }
        else {
            if (fresh.delete(track.index)) {
                console.error(`    Transcribing audio track ${track.index}`);
            }

            const transcript = await transcripts.get(track.index);

            problem = transcript
                ? (untaggedProblem(srt, video, transcript, untagged) ??
                  syncSub(srt, transcript))
                : {
                      kind: 'FAILED',
                      reason: 'transcription failed, see the logs',
                  };
        }

        if (problem && problem.kind !== 'SKIPPED') {
            console.log(`${problem.kind}\t${srt}\t${problem.reason}`);
        }
        if (problem) {
            console.error(
                `    ${PROBLEM_LABELS[problem.kind]}: ${problem.reason}`,
            );
        }

        state.subs[srt] = {
            ...(problem ? { failed: problem.reason } : {}),
            srt: hashFile(srt),
            video: videoFp,
        };
    }
};

/**
 * Waits for the transcripts of a video without syncing its subtitles, which
 * are left as they are so a later sync picks them up from the cache.
 *
 * @param planned the video and its subtitles
 */
const transcribeVideo = async (planned: PlannedVideo): Promise<void> => {
    const { fresh, subs, transcripts, video } = planned;

    console.error(`\n${video}`);

    for (const { srt, wrongLanguage: other } of subs) {
        if (other) {
            console.error(
                `  Skipping ${subLabel(srt, video)}: its words are in ${other}`,
            );
        }
    }

    for (const [index, transcript] of transcripts) {
        if (fresh.has(index)) {
            console.error(`  Transcribing audio track ${index}`);
        }
        if (!(await transcript)) {
            console.error(`    Failed to transcribe audio track ${index}`);
        }
    }
};

/**
 * Syncs the subtitles that are new or changed, video by video.
 *
 * @param state the state, which is saved after each video
 */
const sync = async (state: State): Promise<void> => {
    // Group the subtitles by video so each audio track only gets transcribed once
    const videos = new Map<string, string[]>();

    for (const srt of dirs.flatMap((dir) => findFiles(dir, '.srt'))) {
        const video = findVideo(srt);

        if (!video) {
            continue;
        }

        // Forced subs only have a few lines, which isn't enough to sync reliably.
        // Only their suffix is checked since the video's name could have the word.
        if (/forced/i.test(subLabel(srt, video))) {
            continue;
        }

        const known = state.subs[srt];

        if (
            known?.video === videoFingerprint(video) &&
            known.srt === hashFile(srt)
        ) {
            continue;
        }

        videos.set(video, [...(videos.get(video) ?? []), srt]);
    }

    console.error(`${videos.size} video(s) have subtitles to sync`);

    const todo = [...videos];

    if (limit > 0 && todo.length > limit) {
        console.error(
            `Only syncing ${limit} of them, the rest will be synced on the next runs`,
        );
        todo.length = limit;
    }

    const transcriber = new Transcriber();
    const planned: (PlannedVideo | undefined)[] = [];

    try {
        for (let i = 0; i < todo.length; i++) {
            while (planned.length < Math.min(i + 1 + PLAN_AHEAD, todo.length)) {
                const [video, subs] = todo[planned.length];

                planned.push(planVideo(state, transcriber, video, subs));
            }

            const video = planned[i];

            if (!video) {
                continue;
            }

            await (transcribeOnly
                ? transcribeVideo(video)
                : syncVideo(state, video));
            writeState(state);
        }
    }
    catch (e: unknown) {
        transcriber.kill();
        throw e;
    }

    await transcriber.close();
    console.error(`Processed ${todo.length} video(s)`);
};

/**
 * Forgets about deleted subtitles and videos.
 *
 * @param state the state to clean up
 */
const prune = (state: State): void => {
    state.subs = Object.fromEntries(
        Object.entries(state.subs).filter(([path]) => existsSync(path)),
    );

    state.transcripts = Object.fromEntries(
        Object.entries(state.transcripts).filter(([video, entry]) => {
            if (existsSync(video) && videoFingerprint(video) === entry.video) {
                return true;
            }

            Object.values(entry.tracks).forEach((file) => {
                rmSync(file, { force: true });
            });

            return false;
        }),
    );
};

/**
 * Where the magic happens.
 */
const main = async (): Promise<void> => {
    mkdirSync(transcriptsDir, { recursive: true });

    const state = readState();

    if (command === 'backup') {
        backup(state);
    }
    else {
        try {
            await sync(state);
        }
        catch (e: unknown) {
            if (!(e instanceof GpuUnavailableError)) {
                throw e;
            }
            console.error(
                'The GPU is unavailable, the rest will be synced on the next run',
            );
        }
    }

    prune(state);
    writeState(state);
};

if (
    !['backup', 'sync'].includes(command ?? '') ||
    !args.state ||
    dirs.length === 0 ||
    isNaN(limit)
) {
    console.error(USAGE);
    process.exit(1);
}

main().catch((e: unknown) => {
    console.error(e);
    process.exitCode = 1;
});
