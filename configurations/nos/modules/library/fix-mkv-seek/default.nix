{
  ffmpeg-full,
  mkvtoolnix-cli,
  writeShellApplication,
  writers,
  ...
}: let
  script = writers.writePython3Bin "fix-mkv-seek" {
    # E501: long lines are easier to read than wrapped ones here
    # W503: contradicts W504, flake8 disables it by default
    flakeIgnore = ["E501" "W503"];
  } (builtins.readFile ./fix_mkv_seek.py);
in
  writeShellApplication {
    name = "fix-mkv-seek";

    runtimeInputs = [ffmpeg-full mkvtoolnix-cli];

    text = ''
      exec ${script}/bin/fix-mkv-seek "$@"
    '';
  }
