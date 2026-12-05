pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "postgres";
  imageDigest = "sha256:64c8b0d31e4ab6ea665e8426ea406a94bf52de3c05b3a4a8bf713704eefa9328";
  hash = "sha256-Mk8fEBrzlX8XVki2acYGbO84VdWokTZxu0IsnOZnIkE=";
  finalImageName = imageName;
  finalImageTag = "18";
}
