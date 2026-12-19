pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/immich-app/immich-server";
  imageDigest = "sha256:88829492f94adbfd74200408039fb0be870ebeff1c374976a55a8bfdc7f90ed0";
  hash = "sha256-5o8In7jo1lvEgK4dHOc2SmZAxAe5aD82CrzZxtQfr/M=";
  finalImageName = imageName;
  finalImageTag = "v4";
}
