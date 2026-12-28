{buildApp, ...}: let
  inherit (builtins) baseNameOf elem filterSource;
in
  buildApp {
    src =
      filterSource (filepath: type:
        !(elem (baseNameOf filepath) [
          "lists.json"
        ]))
      ./.;

    npmDepsHash = "sha256-THrSoIVCKWjf3KqoJ/PogW2z42IdA1tY7MFGf4DmFOk=";

    runtimeInputs = [];

    meta.description = ''
      Converts a Komga read list into a comics series for reading with mihon.
    '';
  }
