pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/cleanuparr/cleanuparr";
  imageDigest = "sha256:0280612b25c544389bd48e9c2ee638f5c64b4ee64d9670c43dc4f83b398c7cb8";
  hash = "sha256-SUiG2IiclrypSaWw2L6qN2SiwPDjTKKvoSNg0Ry7uvU=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
