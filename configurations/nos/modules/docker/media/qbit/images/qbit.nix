pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/linuxserver/qbittorrent";
  imageDigest = "sha256:5f60c84225b8798b5e5d80773b5f9788858062ae925984be76718bea912f32a7";
  hash = "sha256-RCy6/WIY8tYVuM3GLHjsc/4JGh8yNiMQsoKGNmXQi+k=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
