{
  config,
  lib,
  ...
}: let
  inherit
    (lib)
    attrValues
    filterAttrs
    hasPrefix
    listToAttrs
    mapAttrs
    optionalString
    substring
    toInt
    ;

  parityDrives = filterAttrs (n: v: hasPrefix "p" n) config.fileSystems;
  dataDrives = filterAttrs (n: v: hasPrefix "d" n) config.fileSystems;
in {
  services.snapraid = {
    enable = true;

    # Right after manage-library (00:00, stopped after 6h) to protect what it changed.
    # It waits for the sync if it overruns, so they never run at the same time.
    sync.interval = "06:00";

    dataDisks = listToAttrs (attrValues (mapAttrs (n: fs: {
        name = substring 0 2 n;
        value = fs.mountPoint;
      })
      dataDrives));

    parityFiles = attrValues (mapAttrs (n: fs: "${fs.mountPoint}/snapraid.${
        let
          i = (toInt (substring 1 1 n)) + 1;
        in
          optionalString (i != 1) "${toString i}-"
      }parity")
      parityDrives);

    contentFiles =
      ["/var/snapraid.content"]
      ++ map (fs: "${fs.mountPoint}/content") (attrValues dataDrives);

    extraConfig = ''
      autosave 500
    '';

    exclude = [
      "*.bak"
      "*.unrecoverable"
      "/tmp/"
      "/lost+found/"
      "/downloads/"
      ".AppleDouble"
      "._AppleDouble"
      ".DS_Store"
      ".Thumbs.db"
      ".fseventsd"
      ".Spotlight-V100"
      ".TemporaryItems"
      ".Trashes"
      ".AppleDB"
    ];
  };

  systemd.services = let
    longRunning = {
      restartIfChanged = false;
      serviceConfig.TimeoutStopSec = "10min";
    };
  in {
    snapraid-sync = longRunning;
    snapraid-scrub = longRunning;
  };
}
