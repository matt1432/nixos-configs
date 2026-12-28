pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/linuxserver/bazarr";
  imageDigest = "sha256:80949d78aac6b9b1fb7a242b480e74b0370a80be966fc14bdd2133ecd93098fa";
  hash = "sha256-5tv9luz2LWtE9/RBlJRuMp84fD2zqlbY1ixilK9LxTE=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
