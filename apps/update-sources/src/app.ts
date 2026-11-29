import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { styleText } from 'node:util';

import updateFirefoxAddons from '././firefox';
import updateCaddyPlugins from './caddy';
import updateDocker from './docker';
import updateFlakeInputs from './flake';
import { parseArgs } from './lib';
import updateNixServeNg from './nix-serve-ng';
import runNixUpdate from './nix-update';
import updateNodeModules from './node-modules';
import updateVuetorrent from './vuetorrent';

/* Constants */
const FLAKE = process.env.FLAKE;

if (!FLAKE) {
    console.error('Environment variable FLAKE was not found.\n');
    process.exit(1);
}

const args = parseArgs();

const possibleArgs = [['a', 'all'], ['f']];

const addArg = (neededArgs: string | string[], action: () => void) => {
    neededArgs = Array.isArray(neededArgs) ? neededArgs : [neededArgs];
    possibleArgs.push(neededArgs);
    if (neededArgs.some((arg) => args[arg])) {
        action();
    }
};

const main = async () => {
    addArg('alive-server', () => {
        console.log(runNixUpdate('alive-server') ?? 'No updates');
    });

    addArg(['caddy', 'caddy-plugins'], () => {
        console.log(updateCaddyPlugins() ?? 'No updates');
    });

    addArg('docker', () => {
        console.log(updateDocker() ?? 'No updates');
    });

    addArg('dzgui', () => {
        console.log(runNixUpdate('dzgui') ?? 'No updates');
    });

    addArg('firefox', () => {
        console.log(updateFirefoxAddons() ?? 'No updates');
    });

    addArg(['flake', 'inputs'], () => {
        console.log(updateFlakeInputs() ?? 'No updates');
    });

    addArg('homepage', () => {
        console.log(runNixUpdate('homepage') ?? 'No updates');
    });

    addArg('jmusicbot', () => {
        console.log(runNixUpdate('jmusicbot') ?? 'No updates');
    });

    addArg('komf', () => {
        console.log(runNixUpdate('komf') ?? 'No updates');
    });

    addArg('nix-serve-ng', () => {
        console.log(updateNixServeNg() ?? 'No updates');
    });

    addArg(['node', 'node_modules'], async () => {
        console.log((await updateNodeModules()) ?? 'No updates');
    });

    addArg('pam-fprint-grosshack', () => {
        console.log(runNixUpdate('pam-fprint-grosshack') ?? 'No updates');
    });

    addArg('protonhax', () => {
        console.log(runNixUpdate('protonhax') ?? 'No updates');
    });

    addArg('rpiv-web-tools', () => {
        console.log(
            runNixUpdate('scopedPackages', 'piExtensions', 'rpiv-web-tools') ??
                'No updates',
        );
    });

    addArg('some-sass-language-server', () => {
        console.log(runNixUpdate('some-sass-language-server') ?? 'No updates');
    });

    addArg(['trash', 'trash-d'], () => {
        console.log(runNixUpdate('trash-d') ?? 'No updates');
    });

    addArg('vuetorrent', () => {
        console.log(updateVuetorrent() ?? 'No updates');
    });

    addArg(['h', 'help'], () => {
        console.log(possibleArgs);
    });

    if (args['a'] || args['all']) {
        // Update this first because of nix run cmd
        const firefoxOutput = updateFirefoxAddons();

        console.log(firefoxOutput ?? 'No updates');

        const flakeOutput = updateFlakeInputs();

        console.log(flakeOutput ?? 'No updates');

        const dockerOutput = args['d'] ? null : updateDocker();

        if (!args['d']) {
            console.log(dockerOutput ?? 'No updates');
        }

        const nodeModulesOutput = await updateNodeModules();

        console.log(nodeModulesOutput ?? 'No updates');

        const nixServeNgOutput = updateNixServeNg();

        console.log(nixServeNgOutput ?? 'No updates');

        const vuetorrentOutput = updateVuetorrent();

        console.log(vuetorrentOutput ?? 'No updates');

        const caddyPluginsOutput = updateCaddyPlugins();

        console.log(caddyPluginsOutput ?? 'No updates');

        // nix-update executions
        const nixUpdateOutputs: string[] = [];

        const updatePackage = (
            attr: string,
            scope?: string,
            scopeAttr?: string,
        ): void => {
            const execution = runNixUpdate(attr, scope, scopeAttr);

            if (execution) {
                nixUpdateOutputs.push(execution);
            }
            else {
                console.log('No updates');
            }
        };

        updatePackage('alive-server');
        updatePackage('dzgui');
        updatePackage('homepage');
        updatePackage('jmusicbot');
        updatePackage('komf');
        updatePackage('pam-fprint-grosshack');
        updatePackage('protonhax');
        updatePackage('scopedPackages', 'piExtensions', 'rpiv-web-tools');
        updatePackage('some-sass-language-server');
        updatePackage('trash-d');

        spawnSync(`alejandra -q ${FLAKE}`, [], { shell: true });

        spawnSync('nixFastBuild', [], {
            shell: true,
            stdio: 'inherit',
        });

        const indentOutput = (output: string): string => {
            return `    ${output.replace(/\n*$/g, '').split('\n').join('\n    ')}`;
        };

        const output = ['chore: update sources'];

        if (flakeOutput) {
            output.push(`Flake Inputs:\n${indentOutput(flakeOutput)}\n`);
        }
        if (dockerOutput) {
            output.push(`Docker Images:\n${indentOutput(dockerOutput)}\n`);
        }
        if (firefoxOutput) {
            output.push(`Firefox Addons:\n${indentOutput(firefoxOutput)}\n`);
        }
        if (nodeModulesOutput) {
            output.push(`Node modules:\n${indentOutput(nodeModulesOutput)}\n`);
        }
        if (vuetorrentOutput) {
            output.push(
                `qBittorrent Sources:\n${indentOutput(vuetorrentOutput)}\n`,
            );
        }
        if (caddyPluginsOutput) {
            output.push(
                `Caddy Plugins:\n${indentOutput(caddyPluginsOutput)}\n`,
            );
        }
        if (nixServeNgOutput) {
            output.push(`nix-serve-ng:\n${indentOutput(nixServeNgOutput)}\n`);
        }
        if (nixUpdateOutputs.length > 0) {
            output.push(
                `nix-update executions:\n${indentOutput(nixUpdateOutputs.join('\n'))}\n`,
            );
        }

        if (args['f']) {
            console.log(
                styleText(
                    ['magenta'],
                    `\n\nWriting commit message to ${args['f']}\n`,
                ),
            );
            writeFileSync(args['f'], output.join('\n\n'));
        }
        else {
            console.log(styleText(['magenta'], '\n\nCommit message:\n'));
            console.log(output.join('\n\n'));
        }
    }
    else {
        spawnSync(`alejandra -q ${FLAKE}`, [], { shell: true });
    }
};

main();
