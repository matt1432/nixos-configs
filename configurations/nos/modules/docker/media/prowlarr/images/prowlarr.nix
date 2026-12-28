pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/linuxserver/prowlarr";
  imageDigest = "sha256:e89b1e7cabe90c1764742170febaaf01bb8feb2e59c1bbcdb76a3db20fd33c3f";
  hash = "sha256-dgx1sRbLpMvDWbzuTetP8ksIWCk1Qgj27TG0cIFI6mM=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
