pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/linuxserver/bazarr";
  imageDigest = "sha256:77e30b8d0b2c2c5e23b011bb14b37ca590f17627bf2f0b4852323a3e6acd3ec6";
  hash = "sha256-FPJn85hMQgyx2IV4vLOF2faBra7OVdTziDs95e/zNLI=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
