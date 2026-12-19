pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "qmcgaw/gluetun";
  imageDigest = "sha256:31f4c646cc951549cb4ec7cdf30fbf4089587b580634f623f34fe5233a9645a3";
  hash = "sha256-//jfHKgHdXZKTTVZ94M1L3bMK+ekFrwj0bcyXIdJLo8=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
