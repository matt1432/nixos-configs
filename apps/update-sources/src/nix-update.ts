import { spawnSync } from 'node:child_process';
import { styleText } from 'node:util';

/* Constants */
const FLAKE = process.env.FLAKE;

const getAttrVersion = (attr: string): string => {
    return spawnSync('nix', [
        'eval',
        '--raw',
        `${FLAKE}#${attr}.version`,
    ]).stdout.toString();
};

/*
    The type of a package's passthru.updateScript tells us how to update it:
    - "string" or "path"      -> custom shell script (getExe or ./update.sh)
    - "list" with nix-update  -> generic nix-update-script: [nix-update, extraArgs]
    - "list" otherwise        -> custom script wrapped in a list, which invokes
      nix-update itself; run it with -u since a generic update would resolve
      the wrong version for these
    - "derivation" or missing -> update generically
*/
const getUpdateScript = (attr: string): 'custom' | 'generic' | null => {
    const type = spawnSync('nix', [
        'eval',
        '--raw',
        '--apply',
        'x: builtins.typeOf x',
        `${FLAKE}#${attr}.passthru.updateScript`,
    ])
        .stdout.toString()
        .trim();

    if (type === 'string' || type === 'path') {
        return 'custom';
    }

    if (type !== 'list') {
        return null;
    }

    const elements = spawnSync('nix', [
        'eval',
        '--raw',
        '--apply',
        'x: builtins.concatStringsSep "\n" x',
        `${FLAKE}#${attr}.passthru.updateScript`,
    ])
        .stdout.toString()
        .split('\n');

    return elements.some((element) => element.endsWith('/bin/nix-update'))
        ? 'generic'
        : 'custom';
};

const HASH_MISMATCH = 'hash mismatch in fixed-output derivation';

export const nixUpdateFailures: string[] = [];

const runNixUpdateCmd = (args: string[]): boolean =>
    spawnSync('nix-update', args, {
        cwd: FLAKE,
        stdio: 'inherit',
    }).status === 0;

const buildAttr = (attr: string): { ok: boolean; hashMismatch: boolean } => {
    const build = spawnSync('nix', ['build', '--no-link', `${FLAKE}#${attr}`], {
        cwd: FLAKE,
        encoding: 'utf8',
        maxBuffer: Infinity,
        stdio: ['inherit', 'inherit', 'pipe'],
    });

    if (build.status === 0) {
        return { ok: true, hashMismatch: false };
    }

    process.stderr.write(build.stderr);

    return { ok: false, hashMismatch: build.stderr.includes(HASH_MISMATCH) };
};

/*
    nix-update only refreshes dependency hashes on a version bump, but they can
    also drift at the same version (nixpkgs changes, SNAPSHOT dependencies).
*/
const ensureBuilds = (attr: string): boolean => {
    const firstBuild = buildAttr(attr);

    if (firstBuild.ok) {
        return true;
    }
    if (!firstBuild.hashMismatch) {
        return false;
    }

    console.log(
        styleText(['magenta'], `\nRefreshing dependency hashes of ${attr}:\n`),
    );

    return (
        runNixUpdateCmd(['--flake', attr, '--version', 'skip', '--no-src']) &&
        buildAttr(attr).ok
    );
};

const hasSrcUrl = (attr: string): boolean =>
    spawnSync('nix', ['eval', '--raw', `${FLAKE}#${attr}.src.url`]).status ===
    0;

export default (
    attr: string,
    scope?: string,
    scopeAttr?: string,
): string | null => {
    const realAttr = scope
        ? `${attr}.x86_64-linux.${scope}.${scopeAttr}`
        : attr;
    const cleanAttr = scope ? `${attr}.${scope}.${scopeAttr}` : attr;

    console.log(styleText(['magenta'], `\nUpdating ${cleanAttr}:\n`));

    const OLD_VERSION = getAttrVersion(realAttr);

    const updateArgs = ['--flake', realAttr];

    const script = getUpdateScript(realAttr);

    if (script === 'custom') {
        updateArgs.push('-u');
    }
    else if (script === 'generic' && !hasSrcUrl(realAttr)) {
        // Generic nix-update-scripts re-invoke plain nix-update, which fails
        // on this flake. Without a fetcher url there is no version to bump,
        // so update dependency hashes (e.g. npmDepsHash) only.
        updateArgs.push('--version', 'skip');
    }

    if (!runNixUpdateCmd(updateArgs)) {
        nixUpdateFailures.push(`${cleanAttr}: nix-update failed`);
    }
    else if (!ensureBuilds(realAttr)) {
        nixUpdateFailures.push(`${cleanAttr}: build failed`);
    }

    const NEW_VERSION = getAttrVersion(realAttr);

    return OLD_VERSION !== NEW_VERSION
        ? `${cleanAttr}: ${OLD_VERSION} -> ${NEW_VERSION}`
        : null;
};
