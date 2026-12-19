pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/immich-app/immich-machine-learning";
  imageDigest = "sha256:bf48002b2d1a0e0a63fd4c9d9f43e554fc92c3f488bcf11952f3efe33fb5ca87";
  hash = "sha256-ziQqdSf0n3BH++QykiqlSfhnZnOXFcS3578L6YQFzOo=";
  finalImageName = imageName;
  finalImageTag = "v4";
}
