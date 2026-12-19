pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "nextcloud";
  imageDigest = "sha256:8ab860560f305888a2f721cc8ad7e5e100e0157ad5e69b8eecf6f6a4c5115b72";
  hash = "sha256-c0tRX2iM48sfkjUT397whq8oa4r0hirvD58vK/DlkKI=";
  finalImageName = imageName;
  finalImageTag = "fpm";
}
