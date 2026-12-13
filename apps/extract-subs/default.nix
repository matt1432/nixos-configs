{
  buildApp,
  ffmpeg_7-full,
  mkvtoolnix-cli,
  ...
}:
buildApp {
  src = ./.;
  npmDepsHash = "sha256-pAuPc1nh76htWRxYk0h5bpcUWvONNuOA2kamXn1VKS0=";

  runtimeInputs = [
    ffmpeg_7-full
    mkvtoolnix-cli
  ];

  meta.description = ''
    Extract all `srt` subtitle files from a `mkv` video with the appropriate name.
  '';
}
