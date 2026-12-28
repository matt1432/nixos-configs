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

    npmDepsHash = "sha256-v/Tks5fRHNi0qruvehY3EaTDpAEjf/LzSSu8xKl5e+w=";

    runtimeInputs = [];

    meta.description = ''
      Converts a Komga read list into a comics series for reading with mihon.
    '';
  }
