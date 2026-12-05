pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "data.forgejo.org/forgejo/runner";
  imageDigest = "sha256:89b58bbed7d829a0a9f50044440c6d7139df656fdb0e47767c1d7b46e48da3ac";
  hash = "sha256-wueHaTYLEYTHoA8dZvbudyTW9e9HKfWFF4HT1WIQMLc=";
  finalImageName = imageName;
  finalImageTag = "12";
}
