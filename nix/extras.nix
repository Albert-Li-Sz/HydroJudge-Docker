# Installed with `nix-env -f nix/extras.nix -iA jar identity` after the
# official `setup.sh --judge` installer, using the nixpkgs channel it set up.
{ pkgs ? import <nixpkgs> { } }:
let
  # JDK 21 creates JARs through a temporary file. Keep it on the working
  # filesystem so the final move does not need a cross-mount fast-copy syscall
  # rejected by the upstream sandbox filter. Contestant java options are intact.
  jarLauncher = pkgs.writeShellScriptBin "jar" ''
    exec ${pkgs.jdk21_headless}/bin/jar "-J-Djava.io.tmpdir=$(pwd -P)" "$@"
  '';
in
{
  jar = pkgs.lib.hiPrio jarLauncher;
  # Account names for the sandbox uid/gid; ~/.nix-profile/etc is mounted as /etc.
  identity = pkgs.runCommand "hydrojudge-identity" { } ''
    mkdir -p "$out/etc" "$out/include" "$out/lib" "$out/share"
    touch "$out/include/.keep" "$out/lib/.keep" "$out/share/.keep"
    printf '%s\n' \
      'root:x:0:0:root:/root:/bin/bash' \
      'judge:x:1536:1536:judge:/w:/bin/bash' > "$out/etc/passwd"
    printf '%s\n' 'root:x:0:' 'judge:x:1536:' > "$out/etc/group"
  '';
}
