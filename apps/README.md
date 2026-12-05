# Apps

This directory contains every derivations for apps exposed by this flake.

## List of my apps found in `self.apps`

| Name | Description |
| ---- | ----------- |
| `eval-warnings` | Forces a fresh evaluation of derivations, bypassing the eval cache, and prints every warning and trace they produce. |
| `extract-subs` | Extract all `srt` subtitle files from a `mkv` video with the appropriate name. |
| `gen-docs` | Generates the READMEs in this repository from nix attributes. |
| `list2series` | Converts a Komga read list into a comics series for reading with mihon. |
| `mc-mods` | Checks if a list of mods have a version available for a specific Minecraft version and a specific loader. |
| `pin-inputs` | Takes a list of inputs to pin to their current rev in `flake.lock`. |
| `sync-subs` | Syncs `srt` subtitle files to whisper transcripts of the audio of their video and keeps an untouched copy of each of them. |
| `update-sources` | Updates all derivation sources in this repository and generates a commit message for the changes made. |
