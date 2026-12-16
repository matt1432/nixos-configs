{
  mainUser,
  pkgs,
  ...
}: let
  python = pkgs.python3.withPackages (ps: [ps.pywayland]);
  powershell = "/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe";
in {
  home-manager.users.${mainUser}.systemd.user.services.wslg-clipboard-images = {
    Unit = {
      Description = "Offer the images copied in Windows to WSLg apps as PNG";
      # WSLg can start after this, and takes the connection down when it restarts.
      StartLimitIntervalSec = 0;
    };

    Service = {
      Environment = ["WAYLAND_DISPLAY=wayland-0"];
      ExecStart = "${python}/bin/python3 ${./offer.py} ${powershell} ${./watch.ps1}";
      Restart = "always";
      RestartSec = 5;
    };

    Install.WantedBy = ["default.target"];
  };
}
