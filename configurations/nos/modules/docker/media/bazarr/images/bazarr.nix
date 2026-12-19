pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/linuxserver/bazarr";
  imageDigest = "sha256:eadd15749fabef3d6a8e4c65488bf71ee4df82e16c8bc7a030abedb0078d3fdb";
  hash = "sha256-aL95cMMw7BIOX1eeEpReKk+qj1dpcxHzcMBaOJ9YLP0=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
