{
  buildApp,
  ffmpeg_7-full,
  mkvtoolnix-cli,
  ...
}:
buildApp {
  src = ./.;
  npmDepsHash = "sha256-nc5jaj9/B7StcfxHGSywl8VawyYaD22lMevEgZuOvfo=";

  runtimeInputs = [
    ffmpeg_7-full
    mkvtoolnix-cli
  ];

  meta.description = ''
    Extract all `srt` subtitle files from a `mkv` video with the appropriate name.
  '';
}
