import type { FfprobeData } from '@dropb/ffprobe';

import { ffprobe } from '@dropb/ffprobe';
import { spawnSync as spawn } from 'child_process';
import { existsSync, renameSync, rmSync, statSync } from 'fs';
import { dirname, join } from 'path';

import { ISO6393To1 } from './lang-codes';

type FFProbeStream = FfprobeData['streams'][0];

/**
 * Exit codes. A failure takes precedence over untagged subs.
 */
const EXIT_FAILURE = 1;
const EXIT_UNTAGGED = 2;

const SPAWN_OPTS = {
    stdio: [process.stdin, process.stdout, process.stderr],
};

/**
 * These are the cli arguments
 *
 * @param videoPath the video file from which we want to extract the subtitles
 * @param languages a comma-separated list of languages (3 letters) to sync the subtitles
 */
const video = process.argv[2];
const languages = process.argv[3]?.split(',');

// Global Vars
const subIndexes: number[] = [];
let videoPath: string;
let baseName: string;

/**
 * Gets the relative path to the subtitle file of a ffmpeg stream.
 *
 * @param sub the stream of the subtitles to extract
 * @returns the path of the subtitle file
 */
const getSubPath = (sub: FFProbeStream): string => {
    const language = ISO6393To1.get(sub.tags.language ?? '');

    const forced = sub.disposition?.forced === 0 ? '' : '.forced';

    const hearingImpaired =
        sub.disposition?.hearing_impaired === 0 ? '' : '.sdh';

    return `${baseName}${forced}.${language}${hearingImpaired}.srt`;
};

/**
 * Removes all subtitles streams from the video file.
 *
 * The remux is written to a temporary file which only replaces
 * the original once ffmpeg succeeded, so a failure can never
 * leave a truncated video file behind.
 */
const removeContainerSubs = (): void => {
    if (subIndexes.length === 0) {
        return;
    }

    // Rewriting a hardlinked file (e.g. still seeding) would duplicate it on disk.
    // Its subs will get removed on a later run once it is the only link left.
    if (statSync(videoPath).nlink > 1) {
        console.warn(`Not removing subtitle streams from hardlinked file ${videoPath}`);

        return;
    }

    const tmpPath = `${videoPath}.tmp`;

    const { status } = spawn(
        'ffmpeg',
        [
            '-nostdin',
            '-n',
            '-i',
            videoPath,
            '-map',
            '0',
            ...subIndexes.map((i) => ['-map', `-0:${i}`]).flat(),
            '-c',
            'copy',
            '-f',
            'matroska',
            tmpPath,
        ],
        SPAWN_OPTS,
    );

    if (status !== 0) {
        rmSync(tmpPath, { force: true });
        console.error(`Failed to remove subtitle streams from ${videoPath}`);
        process.exitCode = EXIT_FAILURE;

        return;
    }

    renameSync(tmpPath, videoPath);
};

/**
 * Extracts a sub of a video file to a subtitle file.
 *
 * @param sub the stream of the subtitles to extract
 */
const extractSub = (sub: FFProbeStream): void => {
    const subFile = join(dirname(videoPath), getSubPath(sub));

    const { status } = spawn(
        'ffmpeg',
        ['-nostdin', '-n', '-i', videoPath, '-map', `0:${sub.index}`, subFile],
        SPAWN_OPTS,
    );

    // Only strip the stream from the container if we have a copy of it
    if (status === 0 || existsSync(subFile)) {
        subIndexes.push(sub.index);
    }
    else {
        console.error(`Failed to extract stream ${sub.index} of ${videoPath}`);
        process.exitCode = EXIT_FAILURE;
    }
};

/**
 * Sorts the list of streams to only keep subtitles
 * that can be extracted.
 *
 * @param lang    the language of the subtitles
 * @param streams the streams
 * @returns the streams that represent subtitles
 */
const findSubs = (lang: string, streams: FFProbeStream[]): FFProbeStream[] => {
    const subs = streams.filter(
        (s) =>
            s.tags?.language &&
            s.tags.language === lang &&
            s.codec_type === 'subtitle',
    );

    const pgs = subs.filter((s) => s.codec_name === 'hdmv_pgs_subtitle');

    // If we only have PGS subs, warn user
    if (pgs.length === subs.length) {
        console.warn(`No SRT subtitle tracks were found for ${lang}`);
    }

    // Remove PGS streams from subs
    return subs.filter((s) => s.codec_name !== 'hdmv_pgs_subtitle');
};

/**
 * Where the magic happens.
 */
const main = async (): Promise<void> => {
    // Get rid of video extension
    baseName = videoPath
        .split('/')
        .at(-1)!
        .replace(/\.[^.]*$/, '');

    // ffprobe the video file to see available sub tracks
    const data = await ffprobe(videoPath);

    if (!data?.streams) {
        console.error(`Couldn't find streams in ${videoPath}`);
        process.exitCode = EXIT_FAILURE;

        return;
    }

    // Text subs without a language can't be matched to the wanted languages
    const untagged = data.streams.filter(
        (s) =>
            s.codec_type === 'subtitle' &&
            s.codec_name !== 'hdmv_pgs_subtitle' &&
            (!s.tags?.language || s.tags.language === 'und'),
    );

    if (untagged.length !== 0) {
        console.warn(
            `Subtitle streams ${untagged.map((s) => s.index).join(', ')} ` +
            `of ${videoPath} have no language`,
        );
        process.exitCode = EXIT_UNTAGGED;
    }

    // Check for languages wanted
    languages.forEach((lang) => {
        const subs = findSubs(lang, data.streams);

        if (subs.length === 0) {
            console.warn(`No subtitle tracks were found for ${lang}`);

            return;
        }

        // Extract all subs
        subs.forEach((sub) => {
            extractSub(sub);
        });
    });

    removeContainerSubs();
};

// Check if there are 2 params
if (video && languages) {
    videoPath = video;
    main().catch((e: unknown) => {
        console.error(`Failed to process ${videoPath}:`, e);
        process.exitCode = EXIT_FAILURE;
    });
}
else {
    console.error('Error: no argument passed');
    process.exit(1);
}
