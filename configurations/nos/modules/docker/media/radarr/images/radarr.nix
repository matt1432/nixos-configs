pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/linuxserver/radarr";
  imageDigest = "sha256:07d984c203ea7f124d7382cf8155b3a84737f2d7877447259c9d20b69702d994";
  hash = "sha256-3nu+kktYuwscrMEGU54+VMoNJ3+nY9OKtz5VFYPG5jo=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
