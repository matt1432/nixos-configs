import { spawnSync } from 'child_process';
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
import { parseArgs } from 'util';

/**
 * Keeps the srt files of a media library synced to the audio of their video.
 *
 * sync-subs backup --state FILE DIR...
 * Saves an untouched copy of every new or replaced srt file as `<srt>.bak`.
 * Run it before anything else modifies the subtitles.
 *
 * sync-subs sync --state FILE [--limit N] DIR...
 * Transcribes the audio of the videos with whisper and syncs their subtitles
 * to the transcript. A subtitle only gets synced again when it or its video changes.
 *
 * Logs go to stderr. Subtitles that couldn't be synced are reported on stdout:
 * FAILED<TAB><srt path><TAB><reason>
 */

const USAGE = [
    'Usage: sync-subs backup --state FILE DIR...',
    '       sync-subs sync --state FILE [--limit N] DIR...',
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

/**
 * When a sync is good enough to keep, based on the tests of the prototype:
 * a wrong episode gets cut in many short segments that each match a few
 * random words, while a real one only has a few segments (cuts or drift).
 */
const MAX_SHORT_SEGMENT_SHARE = 0.05;
const MIN_WINDOW_CUES = 10;
// Same language: most cues share rare words with what is said around them
const MIN_ANCHORED = 0.5;
// Translated subs: only the timing can be compared
const MIN_SPEECH = 0.5;
const MAX_SEGMENTS = 10;

/** Languages in the names of srt files -> tags used by audio streams */
const LANGUAGES: Record<string, string[]> = {
    de: ['ger', 'deu'],
    en: ['eng'],
    es: ['spa'],
    fr: ['fre', 'fra'],
    it: ['ita'],
    ja: ['jpn'],
    pt: ['por'],
};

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
    short_segment_cues: number;
    snapped_cues?: number;
    split_cues?: number;
    windows: { anchored: number; cues: number; from: string; speech: number }[];
}

interface AudioTrack {
    index: number;
    language?: string;
}

/** Thrown when the GPU can't be used, the rest of the run is skipped */
class GpuUnavailableError extends Error {}

const {
    positionals: [command, ...dirs],
    values: args,
} = parseArgs({
    allowPositionals: true,
    options: {
        limit: { default: '0', type: 'string' },
        state: { type: 'string' },
    },
});

const statePath = args.state ?? '';
const transcriptsDir = join(dirname(statePath), 'transcripts');
const limit = Number(args.limit);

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
 * Gets the transcript of an audio track, from the cache when the video didn't change.
 *
 * @param state the state, which keeps track of the cached transcripts
 * @param video the path of the video file
 * @param track the audio track to transcribe
 * @returns the path of the transcript, or undefined if it failed
 */
const getTranscript = (
    state: State,
    video: string,
    track: AudioTrack,
): string | undefined => {
    const fp = videoFingerprint(video);
    const cached = state.transcripts[video];

    if (cached?.video !== fp) {
        Object.values(cached?.tracks ?? {}).forEach((file) => {
            rmSync(file, { force: true });
        });
        state.transcripts[video] = { tracks: {}, video: fp };
    }

    const entry = state.transcripts[video];
    const existing = entry.tracks[track.index];

    if (existing && existsSync(existing)) {
        return existing;
    }

    const name = createHash('sha256')
        .update(`${video}:${track.index}`)
        .digest('hex');
    const file = join(transcriptsDir, `${name}.json`);

    console.error(`    Transcribing audio track ${track.index}`);

    const { status } = helper([
        'transcribe',
        video,
        String(track.index),
        shortLanguage(track.language) ?? 'auto',
        file,
    ]);

    if (status !== 0) {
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
 * @param report       the report of the helper
 * @param sameLanguage whether the subs are in the language of the audio
 * @returns why the sync can't be trusted, or undefined if it can
 */
const rejectReason = (
    report: Report,
    sameLanguage: boolean,
): string | undefined => {
    if (report.error) {
        return report.error;
    }

    const shortShare = report.short_segment_cues / report.cues;

    if (shortShare > MAX_SHORT_SEGMENT_SHARE) {
        return `${percent(shortShare)} of the cues don't match the rest, wrong episode?`;
    }

    const windows = report.windows.filter((w) => w.cues >= MIN_WINDOW_CUES);

    if (sameLanguage) {
        const bad = windows.find((w) => w.anchored < MIN_ANCHORED);

        return bad
            ? `only ${percent(bad.anchored)} of the cues match the audio after ${bad.from}`
            : undefined;
    }

    const segments = report.segments?.length ?? 0;

    if (segments > MAX_SEGMENTS) {
        return `too many cuts (${segments}) to trust a sync without matching words`;
    }

    const bad = windows.find((w) => w.speech < MIN_SPEECH);

    return bad
        ? `the cues don't line up with speech after ${bad.from}`
        : undefined;
};

/**
 * Syncs a subtitle file in place, unless the result can't be trusted.
 *
 * @param srt          the path of the subtitle file
 * @param transcript   the path of the transcript to sync to
 * @param sameLanguage whether the subs are in the language of the transcript
 * @returns why it failed, or undefined if it worked
 */
const syncSub = (
    srt: string,
    transcript: string,
    sameLanguage: boolean,
): string | undefined => {
    const tmp = join(dirname(srt), TMP_NAME);

    try {
        const { status, stdout } = helper(['sync', srt, transcript, tmp]);

        if (status !== 0) {
            return 'the helper crashed, see the logs';
        }

        const report = JSON.parse(stdout) as Report;
        const reason = rejectReason(report, sameLanguage);

        console.error(
            `    ${reason ? 'Rejected' : 'Synced'}: ` +
                `${report.segments?.length ?? 0} segment(s), ` +
                `${report.snapped_cues ?? 0} cue(s) snapped, ` +
                `${report.split_cues ?? 0} split`,
        );

        if (reason) {
            return reason;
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
 * Picks the audio track to sync a subtitle file to: the one in the language
 * of the subs, or else the first one which is usually the original. Translated
 * subs can then only be synced on the timing of the speech.
 *
 * @param srt    the path of the subtitle file
 * @param video  the path of its video file
 * @param tracks the audio tracks of the video
 * @returns the track and whether it is in the language of the subs
 */
const pickTrack = (
    srt: string,
    video: string,
    tracks: AudioTrack[],
): { sameLanguage: boolean; track?: AudioTrack } => {
    const lang = subLanguage(srt, video);
    const same = lang
        ? tracks.find((t) => LANGUAGES[lang].includes(t.language ?? ''))
        : undefined;

    return { sameLanguage: Boolean(same), track: same ?? tracks.at(0) };
};

/**
 * Syncs the subtitles that are new or changed, video by video.
 *
 * @param state the state, which is saved after each video
 */
const sync = (state: State): void => {
    // Group the subtitles by video so each audio track only gets transcribed once
    const videos = new Map<string, string[]>();

    for (const srt of dirs.flatMap((dir) => findFiles(dir, '.srt'))) {
        // Forced subs only have a few lines, which isn't enough to sync reliably
        if (basename(srt).includes('.forced.')) {
            continue;
        }

        const video = findVideo(srt);

        if (!video) {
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

    let count = 0;

    for (const [video, subs] of videos) {
        if (limit > 0 && count >= limit) {
            console.error(
                `Reached the limit of ${limit} videos, the rest will be synced on the next run`,
            );
            break;
        }
        count++;

        const tracks = audioTracks(video);
        const fp = videoFingerprint(video);

        console.error(`\n${video}`);

        for (const srt of subs) {
            console.error(`  Syncing ${subLabel(srt, video)}`);

            const { sameLanguage, track } = pickTrack(srt, video, tracks);
            let reason: string | undefined;

            if (!track) {
                reason = 'no audio track';
            }
            else {
                const transcript = getTranscript(state, video, track);

                reason = transcript
                    ? syncSub(srt, transcript, sameLanguage)
                    : 'transcription failed, see the logs';
            }

            if (reason) {
                console.error(`    Failed: ${reason}`);
                console.log(`FAILED\t${srt}\t${reason}`);
            }

            state.subs[srt] = {
                ...(reason ? { failed: reason } : {}),
                srt: hashFile(srt),
                video: fp,
            };
        }

        writeState(state);
    }

    console.error(`Processed ${count} video(s)`);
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
const main = (): void => {
    mkdirSync(transcriptsDir, { recursive: true });

    const state = readState();

    if (command === 'backup') {
        backup(state);
    }
    else {
        try {
            sync(state);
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

main();
