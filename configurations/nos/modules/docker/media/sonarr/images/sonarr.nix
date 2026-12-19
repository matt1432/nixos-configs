pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/linuxserver/sonarr";
  imageDigest = "sha256:cc6192b35a9e29b784f7ea5f5d0aed048efbecc31289283c502814c51cb56ec7";
  hash = "sha256-rWLQC5wsUIG3Bi+lskbDTHrtcRYxL6rcDXTFty5SKXg=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
