pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/linuxserver/qbittorrent";
  imageDigest = "sha256:bed7ec2b4268d7a904c864440a78c18ecc53e6b7e054413e9d1c99afb8c7f163";
  hash = "sha256-WYY+yBM7tcosoiqXwubZix7q1pyuMyZiUFw5qGV/Jqo=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
