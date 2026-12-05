{
  buildApp,
  ffmpeg-full,
  python3Packages,
  writers,
  ...
}: let
  helper = writers.writePython3Bin "sync-subs-helper" {
    libraries = [python3Packages.whisperx];
    # E501: long lines are easier to read than wrapped ones here
    # W503: contradicts W504, flake8 disables it by default
    flakeIgnore = ["E501" "W503"];
  } (builtins.readFile ./helper/sync_subs_helper.py);
in
  buildApp {
    src = ./.;
    npmDepsHash = "sha256-UeIlCT8em7rS2Oc9fsiqSEuUhe+JWofEFxOCRzP7SaY=";

    runtimeInputs = [
      ffmpeg-full
      helper
    ];

    meta.description = ''
      Syncs `srt` subtitle files to whisper transcripts of the audio of their video
      and keeps an untouched copy of each of them.
    '';
  }
