pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/linuxserver/qbittorrent";
  imageDigest = "sha256:28815c59056685ecaa8a5daa56c632912093f834268f29763bb51c48600167fc";
  hash = "sha256-asruallPEzlrYFxANn2ab8LQsYHIAD+WS0MbLNRkUqw=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
