pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/immich-app/immich-server";
  imageDigest = "sha256:f77527b0defb6cb2a031913d654664096258383d80888cae77c15661b9593907";
  hash = "sha256-WyNI/jpNHhWfvptFZzb/LBta+TTYuGVUbjjBipg12Tg=";
  finalImageName = imageName;
  finalImageTag = "v4";
}
