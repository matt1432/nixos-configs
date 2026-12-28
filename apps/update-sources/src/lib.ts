import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

/* Types */
interface Args {
    f: string | undefined;
    [name: string]: unknown;
}

export const parseArgs = (): Args => {
    const args = {} as Args;
    let previousFlag: string | null = null;

    for (let i = 2; i < process.argv.length; ++i) {
        const arg = process.argv[i];

        if (arg.toString().startsWith('--')) {
            previousFlag = arg.toString().replace(/^--/, '');
            args[previousFlag] = true;
        }
        else if (arg.toString().startsWith('-')) {
            for (const char of Array.from(arg.toString().replace(/^-/, ''))) {
                previousFlag = char;
                args[previousFlag] = true;
            }
        }
        else if (previousFlag) {
            args[previousFlag] = arg;
            previousFlag = null;
        }
        else {
            console.error(`Could not parse argument: ${arg.toString()}`);
        }
    }

    return args;
};

interface NurlReturn {
    args: {
        hash: string;
        owner: string;
        repo: string;
        rev: string;
    };
    fetcher: string;
}

export const parseNurl = (url: string): NurlReturn => {
    return JSON.parse(
        spawnSync(['nurl', url, '--json'].join(' '), [], {
            shell: true,
        }).stdout.toString(),
    ) as NurlReturn;
};

export const parseFetchurl = (url: string): string => {
    return JSON.parse(
        spawnSync(
            [
                'nix',
                'store',
                'prefetch-file',
                '--refresh',
                '--json',
                '--hash-type',
                'sha256',
                url,
                '--name',
                '"escaped"',
            ].join(' '),
            [],
            { shell: true },
        ).stdout.toString(),
    ).hash;
};

export const replaceInFile = (
    replace: RegExp,
    replacement: string,
    file: string,
): void => {
    const fileContents = readFileSync(file);

    const replaced = fileContents.toString().replace(replace, replacement);

    writeFileSync(file, replaced);
};

export const npmRun = (
    args: string[],
    workspaceDir: string,
    okStatuses: number[] = [0],
): string => {
    const { status, stdout, stderr } = spawnSync('npm', args, {
        cwd: workspaceDir,
    });

    if (status === null || !okStatuses.includes(status)) {
        throw new Error(
            `npm ${args.join(' ')} failed in ${workspaceDir} (status ${status}):\n${stderr.toString()}`,
        );
    }

    return stdout.toString();
};
