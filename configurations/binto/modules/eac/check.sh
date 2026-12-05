# Checks the running boot against the EAC Linux v2 requirements.
# Adapted from https://tangled.org/neoney.tngl.sh/nixus (MIT)
fail=0
ok() { printf '  \033[32mPASS\033[0m %s\n' "$*"; }
bad() {
  printf '  \033[31mFAIL\033[0m %s\n' "$*"
  fail=1
}
warn() { printf '  \033[33mWARN\033[0m %s\n' "$*"; }
efivar() { tail -c +5 "/sys/firmware/efi/efivars/$1" 2>/dev/null | tr -d '\0'; }
LOADER_GUID=4a67b082-0a4c-41cf-b6c7-440b29bb8c4f

echo "EAC Linux v2 readiness"

if [ "$(od -An -t u1 -j4 -N1 /sys/firmware/efi/efivars/SecureBoot-8be4df61-93ca-11d2-aa0d-00e098032b8c 2>/dev/null | tr -d ' ')" = 1 ]; then
  ok "Secure Boot enabled"
else bad "Secure Boot disabled"; fi

if mokutil --list-enrolled 2>/dev/null | grep -q 'Subject:'; then
  bad "MOKs enrolled (EAC requires every MOK to be well-known)"
else ok "no MOKs enrolled"; fi

image=$(efivar "LoaderImageIdentifier-$LOADER_GUID")
if [ -z "$image" ]; then
  bad "no systemd-boot loader variables (not booted via systemd-boot?)"
else
  # vfat lookups are case-insensitive, so the firmware's spelling resolves.
  path="$esp${image//\\//}"
  if cmp -s "$signed_sdboot" "$path"; then
    ok "booted via the CachyOS-signed systemd-boot"
  elif [ ! -r "$path" ]; then
    warn "cannot read $path to verify the boot manager"
  else bad "booted via $image, which is not the CachyOS-signed systemd-boot"; fi
fi

case "$(uname -r)" in
  *-cachyos-eac) ok "running the CachyOS EAC kernel $(uname -r)" ;;
  *) bad "running kernel $(uname -r) is not the CachyOS EAC one" ;;
esac

if [ "$(cat /sys/class/tpm/tpm0/tpm_version_major 2>/dev/null)" = 2 ]; then ok "TPM 2.0 present"; else bad "no TPM 2.0"; fi

# securityfs files always report size 0 (and this one is root-only), so test existence.
if [ -e /sys/kernel/security/tpm0/binary_bios_measurements ]; then ok "measured boot event log present"; else bad "no TPM event log"; fi

if grep -q '\[integrity\]' /sys/kernel/security/lockdown 2>/dev/null; then ok "lockdown: integrity"; else bad "lockdown: $(cat /sys/kernel/security/lockdown 2>/dev/null || echo unavailable)"; fi

if [ "$(cat /proc/sys/kernel/kexec_load_disabled 2>/dev/null)" = 1 ]; then ok "kexec disabled"; else bad "kexec not disabled"; fi

if grep -qw bpf <(tr ',' '\n' </sys/kernel/security/lsm 2>/dev/null); then ok "BPF LSM active"; else bad "BPF LSM not active"; fi

if [ -n "$(ls -A /sys/kernel/iommu_groups 2>/dev/null)" ]; then ok "IOMMU enabled"; else bad "no IOMMU groups (enable IOMMU in firmware)"; fi
if grep -qw 'iommu.passthrough=0' /proc/cmdline; then ok "iommu.passthrough=0"; else bad "iommu.passthrough=0 missing from cmdline"; fi

if [ "$(cat /sys/module/module/parameters/sig_enforce 2>/dev/null)" = Y ]; then ok "module signature enforcement"; else bad "module.sig_enforce not active"; fi

t=$(cat /proc/sys/kernel/tainted)
if [ $((t & 8192)) -ne 0 ]; then bad "kernel tainted by an unsigned module"; else ok "no unsigned modules loaded"; fi

if [ -x /usr/local/bin/easyanticheat_eos ]; then ok "EAC service binary installed"; else warn "/usr/local/bin/easyanticheat_eos missing (launch an EAC game once)"; fi

echo
if [ $fail = 0 ]; then echo "All checks passed"; else
  echo "Some checks failed"
  exit 1
fi
