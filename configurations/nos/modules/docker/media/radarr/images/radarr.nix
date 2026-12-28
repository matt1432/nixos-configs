pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/linuxserver/radarr";
  imageDigest = "sha256:19c62708aa10459ab1a71261e0b3d4827f619a08a6b0d9b10deea854b587f25a";
  hash = "sha256-6rQaG8Ubo9CAYdFN4960yjPsDNrdpohkYHt5JgFxKHk=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
