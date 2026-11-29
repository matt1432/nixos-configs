pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "docker";
  imageDigest = "sha256:788c403e819858c41171119a6fa32ac79431d3ea5b50596a9712a5a7db5a1679";
  hash = "sha256-dmS0hwfp3mu2SDRO1dOYioe2AkhPCo8mWAnxArLK5nA=";
  finalImageName = imageName;
  finalImageTag = "dind";
}
