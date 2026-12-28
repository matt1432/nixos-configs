pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "nextcloud";
  imageDigest = "sha256:d18978baeff6d2d032ea8f77da2ca0616414efc4dd5458124d913b22132ff4ca";
  hash = "sha256-c0tRX2iM48sfkjUT397whq8oa4r0hirvD58vK/DlkKI=";
  finalImageName = imageName;
  finalImageTag = "fpm";
}
