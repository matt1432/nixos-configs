self: {
  config,
  lib,
  pkgs,
  ...
}: let
  inherit (builtins) fromJSON toJSON;
  inherit (lib) getExe mkDefault mkEnableOption mkIf mkMerge;

  cfg = config.programs.claude-code;

  nosCfg = self.nixosConfigurations.nos.config;

  searxCfg =
    nosCfg.services.searx.settings.server or {
      bind_address = "127.0.0.1";
      port = 8080;
    };
  inherit (searxCfg) bind_address port;

  strataEndpoint = "http://${bind_address}:9292";
  strataKey =
    nosCfg.virtualisation.docker.compose.strata.services.strata.environment.API_KEY or "none";
  strataModel = "qwen3.8-flash-next-gyro-gyro-s";

  # Anthropic's servers run the built-in WebSearch tool, so it returns no results through Strata
  searxMcpConfig = pkgs.writeText "claude-local-mcp.json" (toJSON {
    mcpServers.searxng = {
      command = getExe pkgs.mcp-searxng;
      env.SEARXNG_URL = "http://${bind_address}:${toString port}";
    };
  });

  claude-local = pkgs.writeShellApplication {
    name = "claude-local";
    text = ''
      unset ANTHROPIC_API_KEY

      export ANTHROPIC_BASE_URL="${strataEndpoint}"
      export ANTHROPIC_AUTH_TOKEN="${strataKey}"

      export ANTHROPIC_MODEL="${strataModel}"
      export ANTHROPIC_DEFAULT_FABLE_MODEL="${strataModel}"
      export ANTHROPIC_DEFAULT_OPUS_MODEL="${strataModel}"
      export ANTHROPIC_DEFAULT_SONNET_MODEL="${strataModel}"
      export ANTHROPIC_DEFAULT_HAIKU_MODEL="${strataModel}"
      export CLAUDE_CODE_SUBAGENT_MODEL="${strataModel}"

      # Claude Code assumes a 1M window for models it doesn't know
      export CLAUDE_CODE_MAX_CONTEXT_TOKENS=262144

      # Deferred tools can't be found through Strata
      export ENABLE_TOOL_SEARCH=false

      export CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1

      exec ${getExe cfg.finalPackage} \
          --mcp-config ${searxMcpConfig} \
          --disallowedTools WebSearch \
          "$@"
    '';
  };
in {
  options.programs.claude-code.local.enable = mkEnableOption ''
    the `claude-local` command, which runs Claude Code against Strata on nos
  '';

  config = mkIf cfg.enable (mkMerge [
    {
      programs.claude-code = {
        package = mkDefault pkgs.llm-agents.claude-code;
        settings = {
          disableClaudeAiConnectors = true;
          disableBundledSkills = true;
          disableWorkflows = true;
          disableArtifact = true;
          statusLine = {
            type = "command";
            command = getExe pkgs.llm-agents.ccstatusline;
            refreshInterval = 60;
          };
          promptSuggestionEnabled = false;
          awaySummaryEnabled = false;
          theme = "dark";
          autoMemoryEnabled = false;
        };
        rules.preferences = ./rules/preferences.md;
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

              (separator "14")

              {
                id = "15";
                type = "git-branch";
                color = "blue";
              }
              {
                id = "16";
                type = "git-insertions";
                color = "green";
              }
              {
                id = "17";
                type = "git-deletions";
                color = "red";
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
    }

    (mkIf cfg.local.enable {
      home.packages = [claude-local];
    })
  ]);

  # For accurate stack trace
  _file = ./default.nix;
}
