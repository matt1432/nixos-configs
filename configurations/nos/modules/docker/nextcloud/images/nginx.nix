pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "nginx";
  imageDigest = "sha256:d7651a0bea498cc758e97b83fd83bfd43971169f4a5ef8009ccda1cec48813e7";
  hash = "sha256-PBI7He1id9Mpn79oZk7KHLOAvKM3bH8cTlGyz4Glzww=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
