{
  lib,
  llm-agents,
  mainUser,
  pkgs,
  ...
}: let
  inherit (builtins) fromJSON toJSON;
  inherit (lib) attrValues mkForce;

  dotnet-combined = with pkgs.dotnetCorePackages;
    combinePackages [
      sdk_8_0-bin
      sdk_10_0-bin
    ];
in {
  nixpkgs.overlays = [llm-agents.overlays.shared-nixpkgs];

  # https://nix-community.github.io/NixOS-WSL/how-to/vscode.html
  programs.nix-ld = {
    enable = true;
    libraries = with pkgs; [
      stdenv.cc.cc.lib
      zlib
      openssl
      libffi
      glibc
    ];
  };

  environment = {
    variables = rec {
      DOTNET_ROOT = "${dotnet-combined}/share/dotnet";

      # https://github.com/dotnet/sdk/issues/51693#issuecomment-3584569224
      DOTNET_ROOT_X64 = DOTNET_ROOT;

      TF_VAR_env = "dev";
      TF_VAR_suffix = "-mh";
      AWS_SDK_LOAD_CONFIG = "1";
      BROWSER = "/home/${mainUser}/.local/bin/firefox";
    };

    localBinInPath = true;

    systemPackages = attrValues {
      inherit
        (pkgs)
        amazon-ecr-credential-helper
        awscli2
        gcc
        gnumake
        jira-cli-go
        openssl
        tfenv
        uv
        xdg-utils
        ;

      inherit dotnet-combined;
      inherit (pkgs.llm-agents) coderabbit-cli;

      claude-desktop = pkgs.symlinkJoin {
        name = "claude-desktop-wslg";
        paths = [pkgs.llm-agents.claude-desktop];
        nativeBuildInputs = [pkgs.makeWrapper];
        postBuild = ''
          # The Start menu launches this without the login env, so the
          # theme dirs and the cursors from ../wslg are added explicitly.
          wrapProgram "$out/bin/claude-desktop" \
            --prefix XDG_DATA_DIRS : "${pkgs.gsettings-desktop-schemas}/share/gsettings-schemas/${pkgs.gsettings-desktop-schemas.name}" \
            --prefix XDG_DATA_DIRS : "${pkgs.gtk3}/share/gsettings-schemas/${pkgs.gtk3.name}" \
            --prefix XDG_DATA_DIRS : "${lib.makeSearchPath "share" (with pkgs; [adw-gtk3 flat-remix-icon-theme adwaita-icon-theme hicolor-icon-theme])}" \
            --set-default GDK_PIXBUF_MODULE_FILE "${pkgs.librsvg.out}/lib/gdk-pixbuf-2.0/2.10.0/loaders.cache" \
            --prefix XCURSOR_PATH : "${pkgs.adwaita-icon-theme}/share/icons" \
            --run 'export XCURSOR_PATH="$HOME/.local/share/icons''${XCURSOR_PATH:+:$XCURSOR_PATH}"' \
            --set-default XCURSOR_THEME Windows \
            --set-default XCURSOR_SIZE 24 \
            --add-flags "--ozone-platform=wayland --enable-features=WaylandWindowDecorations"
        '';
      };

      # https://github.com/npm/promise-spawn/blob/e19bfab86f4370eb52911032cae8e4d887e6cd1f/lib/index.js#L159
      sensible-browser = pkgs.writeShellApplication {
        name = "sensible-browser";
        text = ''
          exec "$BROWSER" "$@"
        '';
      };
    };
  };

  # Claude Desktop's bubblewrap sandbox maps only the user's uid, so the root-owned systemd file this
  # option includes in /etc/ssh/ssh_config shows up as owned by nobody, and ssh refuses to run there.
  programs.ssh.systemd-ssh-proxy.enable = false;

  home-manager.users.${mainUser} = {
    imports = [
      ({
        config,
        lib,
        ...
      }: let
        inherit (config.lib.file) mkOutOfStoreSymlink;
      in {
        home.sessionPath = ["$HOME/.dotnet/tools"];

        programs.bash.bashrcExtra = ''
          source ~/.landr.sh
        '';

        programs.claude-code = {
          enable = true;
          package = pkgs.llm-agents.claude-code;
          context = ./config/CLAUDE.md;
          settings = {
            disableClaudeAiConnectors = true;
            disableBundledSkills = true;
            disableWorkflows = true;
            disableArtifact = true;
            statusLine = {
              type = "command";
              command = "bash -c 'command -v npx >/dev/null || . \"$HOME/.nvm/nvm.sh\"; npx -y ccstatusline@latest'";
              refreshInterval = 60;
            };
            promptSuggestionEnabled = false;
            awaySummaryEnabled = false;
            theme = "dark";
            autoMemoryEnabled = false;
            permissions.allow = [
              "Bash(jira issue view:*)"
              "Bash(jira issue list:*)"
              "Bash(jira sprint list:*)"
              "Bash(jira project list:*)"
              "Bash(jira me)"
            ];
          };
        };

        xdg.configFile."ccstatusline/settings.json".text = let
          zeroWidthSpace = fromJSON ''"​"'';

          separator = id: {
            inherit id;
            type = "custom-text";
            customText = "|";
            color = "brightBlack";
          };
        in
          toJSON {
            version = 4;
            lines = [
              [
                {
                  id = "1";
                  type = "context-length";
                  color = "yellow";
                  bold = true;
                  rawValue = true;
                }
                {
                  id = "2";
                  type = "custom-text";
                  customText = "(";
                  color = "brightBlack";
                  merge = "no-padding";
                }
                {
                  id = "3";
                  type = "context-percentage";
                  color = "brightBlack";
                  rawValue = true;
                  merge = "no-padding";
                }
                {
                  id = "4";
                  type = "custom-text";
                  customText = ")";
                  color = "brightBlack";
                }

                (separator "5")

                {
                  id = "6";
                  type = "cache-timer";
                  color = "cyan";
                }

                (separator "7")

                {
                  id = "8";
                  type = "model";
                  color = "magenta";
                  rawValue = true;
                }
                {
                  id = "12";
                  type = "thinking-effort";
                  color = "magenta";
                  rawValue = true;
                }

                (separator "9")

                {
                  id = "10";
                  type = "session-usage";
                  color = "green";
                }
                {
                  id = "11";
                  type = "weekly-usage";
                  color = "green";
                }
              ]

              [
                {
                  id = "13";
                  type = "custom-text";
                  customText = zeroWidthSpace;
                }
              ]

              []
            ];

            flexMode = "full";
            compactThreshold = 60;
            colorLevel = 2;
            defaultSeparator = " ";
            inheritSeparatorColors = false;
            globalBold = false;
            powerline = {
              enabled = false;
              separators = [" "];
              separatorInvertBackground = [false];
              startCaps = [];
              endCaps = [];
              autoAlign = false;
            };
          };

        programs.gh = {
          enable = true;
          extensions = [pkgs.gh-stack];
          gitCredentialHelper.enable = false;
          settings = {
            git_protocol = "https";
            aliases.co = "pr checkout";
          };
        };

        home.file.".local/bin/firefox".source = mkOutOfStoreSymlink "/mnt/c/Program Files/Firefox Developer Edition/firefox.exe";

        # Support claude:// links from Windows
        home.activation.claudeUrlHandler = let
          regFile = pkgs.writeText "claude-url-handler.reg" ''
            REGEDIT4

            [HKEY_CURRENT_USER\Software\Classes\claude]
            @="URL:claude"
            "URL Protocol"=""

            [HKEY_CURRENT_USER\Software\Classes\claude\shell\open\command]
            @="\"C:\\Program Files\\WSL\\wslg.exe\" -d NixOS --cd \"~\" -- /run/current-system/sw/bin/claude-desktop \"%1\""
          '';
          reg = "/mnt/c/Windows/System32/reg.exe";
        in
          lib.hm.dag.entryAfter ["writeBoundary"] ''
            if [ -x ${reg} ]; then
              run ${reg} import "$(/bin/wslpath -w ${regFile})"
            fi
          '';

        home.file.".docker/config.json".text = mkForce ''
          {
            "psFormat": "table {{.ID}}\\t{{.Image}}\\t{{.Names}}\\t{{.Status}}",
            "credHelpers":{"714500182046.dkr.ecr.us-east-1.amazonaws.com":"ecr-login"}
          }
        '';
      })
    ];
  };
}
