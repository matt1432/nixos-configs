{
  buildApp,
  ffmpeg_7-full,
  mkvtoolnix-cli,
  ...
}:
buildApp {
  src = ./.;
  npmDepsHash = "sha256-9aQlYrpFTCsuY2QoyTJLGz1SHiFuROlpaWLiGqhd270=";

  runtimeInputs = [
    ffmpeg_7-full
    mkvtoolnix-cli
  ];

  meta.description = ''
    Extract all `srt` subtitle files from a `mkv` video with the appropriate name.
  '';
}
