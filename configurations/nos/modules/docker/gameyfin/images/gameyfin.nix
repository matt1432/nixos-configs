pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/gameyfin/gameyfin";
  imageDigest = "sha256:145c20555a2afd0d92fc88c6db03ebbfa8c22ce0691e099c848b8154034126b5";
  hash = "sha256-ezg1mReHMSCsB77MxgfeYOCIHun+dBhiQ7jm5FFFMb8=";
  finalImageName = imageName;
  finalImageTag = "2";
}
