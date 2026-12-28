pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/immich-app/immich-machine-learning";
  imageDigest = "sha256:0d8d2f2fcb6da353f4b1ed033300f96748b4a22153bea0d7c47f95053637ccc5";
  hash = "sha256-QDVnLAsT2CBX8aNW4o0JELn9YBL8ozV4U6OTX6GchBk=";
  finalImageName = imageName;
  finalImageTag = "v4";
}
