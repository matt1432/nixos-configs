{
  buildApp,
  ffmpeg_7-full,
  mkvtoolnix-cli,
  ...
}:
buildApp {
  src = ./.;
  npmDepsHash = "sha256-/lb8lOzU4UqPiFISaoILYyslBPkvOjlh/ADgdMIco5I=";

  runtimeInputs = [
    ffmpeg_7-full
    mkvtoolnix-cli
  ];

  meta.description = ''
    Extract all `srt` subtitle files from a `mkv` video with the appropriate name.
  '';
}
