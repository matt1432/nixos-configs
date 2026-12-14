import type { FfprobeData } from '@dropb/ffprobe';
import type { SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns } from 'child_process';
import type { Stats } from 'fs';

import { ffprobe } from '@dropb/ffprobe';
import { spawnSync as spawn } from 'child_process';
import {
    appendFileSync,
    existsSync,
    readFileSync,
    renameSync,
    rmSync,
    statfsSync,
    statSync,
} from 'fs';
import { dirname, join } from 'path';

import { ISO6393To1 } from './lang-codes';

type FFProbeStream = FfprobeData['streams'][0];

/**
 * Exit codes. A failure takes precedence over untagged subs, which take
 * precedence over subs kept in the container.
 */
const EXIT_FAILURE = 1;
const EXIT_UNTAGGED = 2;
const EXIT_KEPT = 3;

// Subtitle codecs that convert to srt without losing anything. Styled subs (e.g. ASS,
// with typesetting for signs) and image based ones (e.g. PGS) stay in the container.
const TEXT_CODECS = ['mov_text', 'subrip', 'text', 'webvtt'];

// Stream titles are cut to this length when they go in a subtitle file name
const MAX_TITLE_LENGTH = 60;

// Free space left on the drive once the remuxed copy of a video has been written
const MIN_FREE_SPACE = 5 * 1024 ** 3;

const SPAWN_OPTS: SpawnSyncOptionsWithStringEncoding = {
    encoding: 'utf8',
    stdio: ['ignore', 'ignore', 'pipe'],
};

/**
 * These are the cli arguments
 *
 * @param videoPath the video file from which we want to extract the subtitles
 * @param languages a comma-separated list of languages (3 letters) to sync the subtitles
 * @param keptFile  optional, a file that remembers which streams were kept in the
 *                  container because a different subtitle file had their name, so
 *                  later runs don't have to read the whole video again to find out
 * @param doneFile  optional, a file that remembers which videos had nothing left to
 *                  do, so later runs skip them without even probing them
 */
const video = process.argv[2];
const languages = process.argv[3]?.split(',');
const keptFile = process.argv[4];
const doneFile = process.argv[5];

// Global Vars
const subIndexes: number[] = [];
// Streams that were extracted on a previous run
let previouslyExtracted = 0;
// If removing the subs from the container was put off until there's more free space
let lackedSpace = false;
// The streams kept in the container because a different file has their name
const keptStreams: FFProbeStream[] = [];
// The streams removed from the container
let removedIndexes: number[] = [];
let videoPath: string;
let baseName: string;
// The video's links, size and mtime, read once before anything rewrites it
let videoStat: Stats;
const messages: string[] = [];

/**
 * Logs a message about the video file. The path of the video is printed
 * once before its first message so the messages themselves stay short.
 *
 * @param message the message, can span multiple lines
 */
const log = (message: string): void => {
    messages.push(...message.trim().split('\n').map((line) => `  ${line}`));
};

// The messages are printed all at once so they don't get mixed
// up with the ones of files processed at the same time
process.on('exit', () => {
    if (messages.length !== 0) {
        process.stdout.write(`\n${videoPath}\n${messages.join('\n')}\n`);
    }
});

/**
 * Sets the exit code unless one that takes precedence is already set.
 *
 * @param code one of the EXIT_ codes
 */
const setExitCode = (code: number): void => {
    if (!process.exitCode || code < Number(process.exitCode)) {
        process.exitCode = code;
    }
};

/**
 * Gets the part of the name of a subtitle file that follows the name
 * of the video, e.g. '.forced.fr.srt', to keep logs short.
 *
 * @param sub   the stream of the subtitles
 * @param title the title to put in the name of the subtitle file, see getSubPath
 * @returns the suffix of the subtitle file
 */
const subLabel = (sub: FFProbeStream, title = ''): string =>
    `stream ${sub.index} (${getSubPath(sub, title).slice(baseName.length)})`;

/**
 * Gets the path of the temporary file a sub is extracted to. It includes the
 * stream index since streams with the same language and flags share a name.
 *
 * @param sub the stream of the subtitles
 * @returns the path of the temporary file
 */
const getTmpPath = (sub: FFProbeStream): string =>
    join(dirname(videoPath), `${getSubPath(sub)}.${sub.index}.tmp`);

/**
 * Gets the relative path to the subtitle file of a ffmpeg stream.
 *
 * @param sub   the stream of the subtitles to extract
 * @param title a title to tell apart subtitle files that would share
 *              a name, e.g. 'Ep.[Group].en.srt', empty for none
 * @returns the path of the subtitle file
 */
const getSubPath = (sub: FFProbeStream, title = ''): string => {
    const language = ISO6393To1.get(sub.tags.language ?? '');

    const titlePart = title ? `.${title}` : '';

    const forced = sub.disposition?.forced === 0 ? '' : '.forced';

    const hearingImpaired =
        sub.disposition?.hearing_impaired === 0 ? '' : '.sdh';

    return `${baseName}${titlePart}${forced}.${language}${hearingImpaired}.srt`;
};

/**
 * Gets the title of a stream in a form that can go in a file name. Dots
 * separate the parts of subtitle file names (language, flags...) for
 * Jellyfin and sync-subs, so they can't be part of the title.
 *
 * @param sub the stream of the subtitles
 * @returns the title, empty if the stream has none
 */
const getTitle = (sub: FFProbeStream): string =>
    (sub.tags?.title ?? '')
        .replace(/[./\\\0]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_TITLE_LENGTH)
        .trim();

/**
 * @returns the path of the temporary file the remux of the video is written to
 */
const getRemuxPath = (): string => `${videoPath}.tmp`;

/**
 * Gets the ffmpeg arguments of an output that copies the whole video except
 * some subtitle streams.
 *
 * @param indexes the indexes of the streams to leave out
 * @returns the arguments to put after the input
 */
const remuxOutputArgs = (indexes: number[]): string[] => [
    '-map',
    '0',
    ...indexes.flatMap((i) => ['-map', `-0:${i}`]),
    '-c',
    'copy',
    '-f',
    'matroska',
    getRemuxPath(),
];

/**
 * @returns if the drive has room for a remux, which is a full copy of the video
 */
const hasRoomForRemux = (): boolean => {
    const { bavail, bsize } = statfsSync(dirname(videoPath));

    return bavail * bsize >= videoStat.size + MIN_FREE_SPACE;
};

/**
 * Writes the remux without the extracted subtitle streams with mkvmerge.
 *
 * @returns why it failed, undefined if it succeeded
 */
const remuxWithMkvmerge = (): string | undefined => {
    const run = (args: string[]): SpawnSyncReturns<string> =>
        spawn('mkvmerge', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

    // mkvmerge's track ids follow the order of the tracks like ffmpeg's stream
    // indexes, make sure they point to the same subtitle streams anyway
    const identify = run(['-J', videoPath]);

    if (identify.status !== 0) {
        return `${identify.stdout}${identify.stderr}`.trim();
    }

    const tracks = (JSON.parse(identify.stdout) as { tracks: { id: number, type: string }[] }).tracks;

    if (!subIndexes.every((i) => tracks.find((t) => t.id === i)?.type === 'subtitles')) {
        return 'its track ids don\'t match the subtitle streams found by ffprobe';
    }

    // 1 means it succeeded with warnings
    const { status, stdout, stderr } = run([
        '--quiet',
        '-o',
        getRemuxPath(),
        '-s',
        `!${subIndexes.join(',')}`,
        videoPath,
    ]);

    return status === 0 || status === 1 ? undefined : `${stdout}${stderr}`.trim();
};

/**
 * Removes the extracted subtitles streams from the video file.
 *
 * The remux is written to a temporary file which only replaces
 * the original once ffmpeg succeeded, so a failure can never
 * leave a truncated video file behind.
 *
 * @param prepared the streams left out of a remux made while extracting the
 *                 subs, empty if there is none. It's only used if those are
 *                 exactly the streams to remove, a new remux is made otherwise.
 */
const removeContainerSubs = (prepared: number[]): void => {
    const sameStreams = (a: number[], b: number[]): boolean =>
        a.toSorted().join() === b.toSorted().join();

    const usePrepared = prepared.length !== 0 && sameStreams(prepared, subIndexes);

    if (prepared.length !== 0 && !usePrepared) {
        rmSync(getRemuxPath(), { force: true });
    }

    if (subIndexes.length === 0) {
        return;
    }

    // Rewriting a hardlinked file (e.g. still seeding) would duplicate it on disk.
    // Its subs will get removed on a later run once it is the only link left.
    if (isHardlinked()) {
        if (previouslyExtracted === subIndexes.length) {
            return;
        }

        log('Not removing subtitle streams: the file is hardlinked');

        return;
    }

    if (!usePrepared) {
        // Don't fill up the drive with the remux
        if (!hasRoomForRemux()) {
            log('Not removing subtitle streams: not enough free space for the remux');
            lackedSpace = true;

            return;
        }

        const { status, stderr } = spawn(
            'ffmpeg',
            [
                '-nostdin',
                '-hide_banner',
                '-loglevel',
                'error',
                // Overwrite what an interrupted run may have left behind
                '-y',
                '-i',
                videoPath,
                ...remuxOutputArgs(subIndexes),
            ],
            SPAWN_OPTS,
        );

        if (status !== 0) {
            rmSync(getRemuxPath(), { force: true });

            // ffmpeg can't copy some streams that players handle fine (e.g. WebVTT
            // subs, HEVC with a slightly malformed header), mkvmerge can
            const mkvmergeError = remuxWithMkvmerge();

            if (mkvmergeError) {
                rmSync(getRemuxPath(), { force: true });
                log(`Failed to remove subtitle streams:\n${stderr}\nmkvmerge: ${mkvmergeError}`);
                process.exitCode = EXIT_FAILURE;

                return;
            }
        }
    }

    renameSync(getRemuxPath(), videoPath);
    removedIndexes = subIndexes;
    log(
        `Removed ${subIndexes.length} subtitle stream(s) from the container` +
        (previouslyExtracted ? ` (${previouslyExtracted} extracted on a previous run)` : ''),
    );
};

/**
 * Checks if a subtitle file holds the same subs as a freshly extracted copy.
 * The file may have been cleaned or synced since it was extracted, in which
 * case sync-subs keeps the untouched original next to it as `<srt>.bak`.
 *
 * @param subFile the existing subtitle file
 * @param tmpFile the freshly extracted copy
 * @returns if subFile was extracted from the same stream
 */
const isSameSub = (subFile: string, tmpFile: string): boolean => {
    const extracted = readFileSync(tmpFile);

    return [subFile, `${subFile}.bak`].some(
        (file) => existsSync(file) && readFileSync(file).equals(extracted),
    );
};

/**
 * Gets the subtitle files a sub can be saved to, in order of preference:
 * the plain name, then one with the title of its stream.
 *
 * @param sub the stream of the subtitles
 * @returns the titles to put in the name and the matching file paths
 */
const candidateFiles = (sub: FFProbeStream): { title: string; file: string }[] =>
    [...new Set(['', getTitle(sub)])].map((title) => ({
        title,
        file: join(dirname(videoPath), getSubPath(sub, title)),
    }));

/**
 * @returns if the video has other hardlinks (e.g. it's still seeding)
 */
const isHardlinked = (): boolean => videoStat.nlink > 1;

/**
 * Gets the line identifying a stream in the kept file. It includes the size and
 * mtime of the video so a stream is looked at again once the video changes.
 *
 * @param sub   the stream of the subtitles
 * @param stat  the state of the video
 * @param index the index of the stream in that state of the video
 * @returns the line, without a newline
 */
const keptKey = (sub: FFProbeStream, stat = videoStat, index = sub.index): string =>
    [videoPath, stat.size, stat.mtimeMs, index].join('\t');

/**
 * Reads the streams that were kept in the container on previous runs.
 *
 * @returns the lines of the kept file
 */
const readKept = (): Set<string> =>
    new Set(keptFile && existsSync(keptFile) ? readFileSync(keptFile, 'utf8').split('\n') : []);

/**
 * Remembers the streams kept in the container, as they are in the video once
 * everything else is done: removing other streams changes its size and mtime,
 * and shifts the indexes of the streams that came after them. Workers processing
 * other videos append to the same file, which is safe since each line is a single
 * small write to a file opened in append mode.
 *
 * @param kept the streams that were kept in the container on previous runs
 */
const rememberKept = (kept: Set<string>): void => {
    if (!keptFile) {
        return;
    }

    const stat = statSync(videoPath);

    keptStreams.forEach((sub) => {
        const index = sub.index - removedIndexes.filter((i) => i < sub.index).length;
        const key = keptKey(sub, stat, index);

        if (!kept.has(key)) {
            appendFileSync(keptFile, `${key}\n`);
        }
    });
};

/**
 * Gets the line identifying the current state of the video in the done file. The
 * link count is in it so a hardlinked video is looked at again once it's the only
 * link left, and its subs can be removed from the container.
 *
 * @returns the line, without a newline
 */
const doneKey = (): string => {
    const { size, mtimeMs, nlink } = statSync(videoPath);

    return [videoPath, size, mtimeMs, nlink].join('\t');
};

/**
 * @returns if a previous run left nothing to do on the video in its current state
 */
const isDone = (): boolean =>
    Boolean(doneFile) &&
    existsSync(doneFile) &&
    readFileSync(doneFile, 'utf8').split('\n').includes(doneKey());

/**
 * Remembers that nothing is left to do on the video, unless something failed,
 * got put off or needs attention (subs without a language and subs kept in the
 * container get reported every run until they are fixed).
 * Appending is safe for the same reason as in rememberKept.
 */
const rememberDone = (): void => {
    if (doneFile && !process.exitCode && !lackedSpace) {
        appendFileSync(doneFile, `${doneKey()}\n`);
    }
};

/**
 * Checks if extracting a sub could change anything, without reading the whole
 * video like an extraction does. When every name it could be saved to is taken,
 * it's only extracted to compare it with those files, and that's pointless if:
 *  - the video is hardlinked: its streams can't be removed from the container
 *    for now anyway, whether the sub turns out to have been extracted before or not.
 *  - a previous run already found it differs from those files (and the video
 *    hasn't changed since).
 *
 * @param sub  the stream of the subtitles
 * @param kept the streams that were kept in the container on previous runs
 * @returns if extracting the sub can't change anything
 */
const isPointless = (sub: FFProbeStream, kept: Set<string>): boolean =>
    candidateFiles(sub).every(({ file }) => existsSync(file)) &&
    (isHardlinked() || kept.has(keptKey(sub)));

/**
 * Extracts subtitle streams to temporary srt files in a single ffmpeg pass,
 * since each pass has to read the whole video file.
 *
 * @param subs      the streams of the subtitles to extract
 * @param withRemux if the same pass also writes a remux of the video without
 *                  those streams, so removing them later doesn't need another
 *                  full read of the video
 * @returns the exit status and errors of ffmpeg
 */
const runExtraction = (
    subs: FFProbeStream[],
    withRemux: boolean,
): { status: number | null; stderr: string } => {
    const { status, stderr } = spawn(
        'ffmpeg',
        [
            '-nostdin',
            '-hide_banner',
            '-loglevel',
            'error',
            '-y',
            '-i',
            videoPath,
            ...subs.flatMap((sub) => ['-map', `0:${sub.index}`, '-f', 'srt', getTmpPath(sub)]),
            ...(withRemux ? remuxOutputArgs(subs.map((sub) => sub.index)) : []),
        ],
        SPAWN_OPTS,
    );

    if (status !== 0) {
        subs.forEach((sub) => {
            rmSync(getTmpPath(sub), { force: true });
        });

        if (withRemux) {
            rmSync(getRemuxPath(), { force: true });
        }
    }

    return { status, stderr };
};

/**
 * Moves a freshly extracted sub to its subtitle file.
 *
 * An existing subtitle file with the same name (an external download, or
 * another stream of the same language and flags) is never overwritten:
 * the sub gets the title of its stream in its name instead, e.g.
 * 'Ep.[Group].en.srt'. The stream is only marked for removal from
 * the container once we know a copy of it exists.
 *
 * @param sub the stream of the extracted subtitles
 */
const saveSub = (sub: FFProbeStream): void => {
    const tmpFile = getTmpPath(sub);
    const candidates = candidateFiles(sub);

    // Already extracted on a previous run (e.g. the video was still hardlinked)
    if (candidates.some(({ file }) => existsSync(file) && isSameSub(file, tmpFile))) {
        rmSync(tmpFile);
        previouslyExtracted++;
        subIndexes.push(sub.index);

        return;
    }

    const free = candidates.find(({ file }) => !existsSync(file));

    if (free === undefined) {
        rmSync(tmpFile);
        log(`Keeping ${subLabel(sub)} in the container: a different file with that name exists`);
        keptStreams.push(sub);
        setExitCode(EXIT_KEPT);

        return;
    }

    renameSync(tmpFile, free.file);
    log(`Extracted ${subLabel(sub, free.title)}`);
    subIndexes.push(sub.index);
};

/**
 * Extracts subs of a video file to subtitle files.
 *
 * @param subs      the streams of the subtitles to extract
 * @param withRemux if the extraction also makes a remux of the video without
 *                  those streams, see runExtraction
 * @returns the streams left out of the remux, empty if none was made
 */
const extractSubs = (subs: FFProbeStream[], withRemux = false): number[] => {
    if (subs.length === 0) {
        return [];
    }

    const { status, stderr } = runExtraction(subs, withRemux);

    if (status === 0) {
        subs.forEach(saveSub);

        return withRemux ? subs.map((sub) => sub.index) : [];
    }

    // Find out if it's the remux or a sub that failed without it. The remux
    // gets made on its own afterwards if it's still needed.
    if (withRemux) {
        return extractSubs(subs);
    }

    if (subs.length === 1) {
        log(`Failed to extract ${subLabel(subs[0])}:\n${stderr}`);
        process.exitCode = EXIT_FAILURE;

        return [];
    }

    // Find out which stream ffmpeg choked on so the others still get extracted
    subs.forEach((sub) => {
        extractSubs([sub]);
    });

    return [];
};

/**
 * Sorts the list of streams to only keep subtitles
 * that can be extracted.
 *
 * @param lang    the language of the subtitles
 * @param streams the streams
 * @returns the streams that represent subtitles
 */
const findSubs = (lang: string, streams: FFProbeStream[]): FFProbeStream[] =>
    streams.filter(
        (s) =>
            s.tags?.language === lang &&
            s.codec_type === 'subtitle' &&
            TEXT_CODECS.includes(s.codec_name ?? ''),
    );

const main = async (): Promise<void> => {
    // Get rid of video extension
    baseName = videoPath
        .split('/')
        .at(-1)!
        .replace(/\.[^.]*$/, '');

    // Probing has to seek into the video, which adds up over a whole library
    if (isDone()) {
        return;
    }

    // ffprobe the video file to see available sub tracks
    const data = await ffprobe(videoPath);

    if (!data?.streams) {
        log('Couldn\'t find streams');
        process.exitCode = EXIT_FAILURE;

        return;
    }

    // Text subs without a language can't be matched to the wanted languages
    const untagged = data.streams.filter(
        (s) =>
            s.codec_type === 'subtitle' &&
            TEXT_CODECS.includes(s.codec_name ?? '') &&
            (!s.tags?.language || s.tags.language === 'und'),
    );

    if (untagged.length !== 0) {
        log(`Subtitle streams ${untagged.map((s) => s.index).join(', ')} have no language`);
        setExitCode(EXIT_UNTAGGED);
    }

    videoStat = statSync(videoPath);
    const kept = readKept();

    // Extract the subs of every wanted language at once, leaving out the ones
    // whose extraction can't change anything so the video doesn't get read for
    // nothing (which is skipped entirely when none are left)
    const wanted = languages.flatMap((lang) => findSubs(lang, data.streams));
    const subs = wanted.filter((sub) => !isPointless(sub, kept));

    // Streams kept on a previous run still need fixing by hand, keep reporting them
    wanted
        .filter((sub) => !subs.includes(sub) && kept.has(keptKey(sub)))
        .forEach((sub) => {
            log(`Keeping ${subLabel(sub)} in the container: a different file with that name exists`);
            keptStreams.push(sub);
            setExitCode(EXIT_KEPT);
        });

    // The subs usually all end up removed from the container, so the remux is
    // made in the same pass instead of reading the whole video a second time
    const prepared = extractSubs(subs, !isHardlinked() && hasRoomForRemux());

    removeContainerSubs(prepared);

    // Both stat the video again since the remux replaced it
    rememberKept(kept);
    rememberDone();
};

// Check if there are 2 params
if (video && languages) {
    videoPath = video;
    main().catch((e: unknown) => {
        log(`Failed to process the file: ${String(e)}`);
        process.exitCode = EXIT_FAILURE;
    });
}
else {
    console.error('Error: no argument passed');
    process.exit(1);
}
