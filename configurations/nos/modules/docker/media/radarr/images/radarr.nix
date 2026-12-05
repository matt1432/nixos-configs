pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/linuxserver/radarr";
  imageDigest = "sha256:77dff080a4596fc5d13ed3af0753aa34747d7b600b8d7b831b6f5bb9e1cbeb9b";
  hash = "sha256-eVoDjhoJAgyYaIfdI0HGjUDDTvVTNWnoXUTZi04xUiw=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
