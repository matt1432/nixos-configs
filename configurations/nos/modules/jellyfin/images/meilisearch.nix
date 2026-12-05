pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "getmeili/meilisearch";
  imageDigest = "sha256:159db8c7967f7443f7f4b73fe0382e31cbdc27727641d9867d246c71685ad0e5";
  hash = "sha256-1r7W5Z5oewiTXPKZKd5V1BNzWQQjK28eajAUpzc2Mqw=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
