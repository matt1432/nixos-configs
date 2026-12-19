self: {
  config,
  lib,
  pkgs,
  ...
}: let
  inherit (builtins) attrNames concatMap elem filter fromJSON isList pathExists readDir readFile split toJSON;
  inherit (lib) concatStringsSep filterAttrs foldl' genAttrs getExe hasInfix head mkDefault mkEnableOption mkIf mkMerge mkOption subtractLists types unique;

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

  ccstatuslineSettings = let
    brailleBlank = fromJSON ''"\u2800"'';

    separator = id: {
      inherit id;
      type = "custom-text";
      customText = "|";
      color = "brightBlack";
    };
  in {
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
          customText = brailleBlank;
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

  # The usage widgets show the Anthropic plan, which claude-local doesn't use
  localCcstatuslineConfig = pkgs.writeText "ccstatusline-local.json" (toJSON (ccstatuslineSettings
    // {
      lines = map (filter (widget: !elem widget.id ["9" "10" "11"])) ccstatuslineSettings.lines;
    }));

  localSettings = pkgs.writeText "claude-local-settings.json" (toJSON {
    statusLine = cfg.settings.statusLine // {command = "${getExe pkgs.llm-agents.ccstatusline} --config ${localCcstatuslineConfig}";};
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
          --settings ${localSettings} \
          "$@"
    '';
  };

  mattpocockSkillsSrc = "${self.inputs.mattpocock-skills-src}/skills";

  # Every skill in the repo by name, whichever category folder it is in
  mattpocockSkillDirs = let
    dirsIn = path: attrNames (filterAttrs (_: type: type == "directory") (readDir path));
  in
    foldl' (
      acc: category: let
        categoryDir = "${mattpocockSkillsSrc}/${category}";
        skills = filter (name: pathExists "${categoryDir}/${name}/SKILL.md") (dirsIn categoryDir);
      in
        acc // genAttrs skills (name: "${categoryDir}/${name}")
    ) {} (dirsIn mattpocockSkillsSrc);

  # The skills a skill calls through the Skill tool
  skillDeps = dir: let
    lines = filter (line: !isList line && hasInfix "Skill tool" line) (split "\n" (readFile "${dir}/SKILL.md"));
  in
    unique (concatMap (line: map head (filter isList (split "\"([a-z-]+)\"" line))) lines);

  selectedSkills = filter (name: mattpocockSkillDirs ? ${name}) cfg.mattpocockSkills;
in {
  options.programs.claude-code.local.enable = mkEnableOption ''
    the `claude-local` command, which runs Claude Code against Strata on nos
  '';

  options.programs.claude-code.mattpocockSkills = mkOption {
    type = types.listOf types.str;
    default = [];
    description = ''
      Names of the skills from https://github.com/mattpocock/skills to install.
      Every skill another selected skill calls has to be listed too.
    '';
  };

  config = mkIf cfg.enable (mkMerge [
    {
      programs.claude-code = {
        package = mkDefault pkgs.llm-agents.claude-code;

        settings = {
          autoMemoryEnabled = false;
          awaySummaryEnabled = false;
          disableClaudeAiConnectors = true;
          disableBundledSkills = true;
          disableDeepLinkRegistration = "disable";
          disableWorkflows = true;
          disableArtifact = true;
          promptSuggestionEnabled = false;

          theme = "dark";
          statusLine = {
            type = "command";
            command = getExe pkgs.llm-agents.ccstatusline;
            refreshInterval = 60;
          };
        };

        rules.preferences = ./rules/preferences.md;
      };

      xdg.configFile."ccstatusline/settings.json".text = toJSON ccstatuslineSettings;
    }

    {
      programs.claude-code.skills = genAttrs selectedSkills (name: mattpocockSkillDirs.${name});

      assertions =
        map (name: {
          assertion = mattpocockSkillDirs ? ${name};
          message = "programs.claude-code.mattpocockSkills: no skill named '${name}' in mattpocock/skills";
        })
        cfg.mattpocockSkills
        ++ map (name: let
          missing = subtractLists cfg.mattpocockSkills (skillDeps mattpocockSkillDirs.${name});
        in {
          assertion = missing == [];
          message = "programs.claude-code.mattpocockSkills: '${name}' calls ${concatStringsSep ", " missing}, which aren't selected";
        })
        selectedSkills;
    }

    (mkIf cfg.local.enable {
      home.packages = [claude-local];
    })
  ]);

  # For accurate stack trace
  _file = ./default.nix;
}
