pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "docker";
  imageDigest = "sha256:2e5afaf0dca61bfd7da2939d4d446772b9fdcd2f9da0d18a4613d4a454dfb30c";
  hash = "sha256-iFkCjhNFOFMt43x8AIz/HN/TRgqK6V68tXAQHf8TCY4=";
  finalImageName = imageName;
  finalImageTag = "dind";
}
