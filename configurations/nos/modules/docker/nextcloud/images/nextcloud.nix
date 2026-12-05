pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "nextcloud";
  imageDigest = "sha256:7a57204ac80a5fb1bf814e8ecdc7ea532f8ec20dfe6a24889cfd8630a1084d60";
  hash = "sha256-ld05aAgkc6TfIZKZj72ERc0oOmXDpK9w0i8jIyM46OU=";
  finalImageName = imageName;
  finalImageTag = "fpm";
}
