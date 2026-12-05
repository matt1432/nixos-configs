import { Accessor, createState } from 'ags';
import { Gdk } from 'ags/gtk4';
import AstalHyprland from 'gi://AstalHyprland';

export const get_hyprland_monitor = (
    monitor: Gdk.Monitor,
): AstalHyprland.Monitor | undefined => {
    const hyprland = AstalHyprland.get_default();

    const manufacturer = monitor.get_manufacturer()?.replace(',', '');
    const model = monitor.get_model()?.replace(',', '');
    const start = `${manufacturer} ${model}`;

    return hyprland
        .get_monitors()
        .find((m) => m.get_description()?.startsWith(start));
};

export const get_hyprland_monitor_desc = (monitor: Gdk.Monitor): string => {
    const hyprland = AstalHyprland.get_default();

    const manufacturer = monitor.get_manufacturer()?.replace(',', '');
    const model = monitor.get_model()?.replace(',', '');
    const start = `${manufacturer} ${model}`;

    return `desc:${hyprland
        .get_monitors()
        .find((m) => m.get_description()?.startsWith(start))
        ?.get_description()}`;
};

const find_gdkmonitor_from_desc = (desc: string): Gdk.Monitor | null => {
    const display = Gdk.Display.get_default();

    for (let m = 0; m < (display?.get_monitors().get_n_items() ?? 0); m++) {
        const monitor = display?.get_monitors().get_item(m) as Gdk.Monitor;

        if (monitor && desc === get_hyprland_monitor_desc(monitor)) {
            return monitor;
        }
    }

    return null;
};

const gdkmonitorAccessors = new Map<string, Accessor<Gdk.Monitor>>();

/**
 * Follows the monitor matching `desc` across hotplugs: when its output is
 * re-created (e.g. the link re-trains right after the compositor starts),
 * windows bound to this get moved to the new Gdk.Monitor instead of staying
 * on the dead one.
 *
 * @param desc the monitor's description, as `desc:...`
 * @returns the matching monitor, or null (any output) until it shows up
 */
export const get_gdkmonitor_from_desc = (
    desc: string,
): Accessor<Gdk.Monitor> => {
    const cached = gdkmonitorAccessors.get(desc);

    if (cached) {
        return cached;
    }

    const [monitor, setMonitor] = createState(find_gdkmonitor_from_desc(desc));

    const sync = () => {
        const found = find_gdkmonitor_from_desc(desc);

        // Keep the last one while it's gone so the window doesn't jump to
        // another output in the meantime.
        if (found && found !== monitor()) {
            setMonitor(found);
        }
    };

    // Gdk and Hyprland can learn about the output in either order
    Gdk.Display.get_default()?.get_monitors().connect('items-changed', sync);
    AstalHyprland.get_default().connect('monitor-added', sync);

    // Astal.Window accepts null (lets the compositor pick), its typing doesn't
    const accessor = monitor as Accessor<Gdk.Monitor>;

    gdkmonitorAccessors.set(desc, accessor);

    return accessor;
};

export const get_monitor_desc = (mon: AstalHyprland.Monitor): string => {
    return `desc:${mon.description}`;
};

// Hyprland's socket only queues 10 pending connections, so identical
// read-only requests that are already in flight share the same answer.
const pendingQueries = new Map<string, Promise<string>>();

export const hyprMessage = (message: string) => {
    if (!message.startsWith('j/')) {
        return sendHyprMessage(message);
    }

    let pending = pendingQueries.get(message);

    if (!pending) {
        pending = sendHyprMessage(message).finally(() => {
            pendingQueries.delete(message);
        });
        pendingQueries.set(message, pending);
    }

    return pending;
};

const sendHyprMessage = (message: string) => {
    return new Promise<string>(
        (resolution = () => {}, rejection = () => {}) => {
            const hyprland = AstalHyprland.get_default();

            try {
                hyprland.message_async(message, (_, asyncResult) => {
                    const result = hyprland.message_finish(asyncResult);

                    resolution(result);
                });
            }
            catch (e) {
                rejection(e);
            }
        },
    );
};

export const centerCursor = (): void => {
    const hyprland = AstalHyprland.get_default();

    let x: number;
    let y: number;
    const monitor = hyprland.get_focused_monitor();

    switch (monitor.get_transform()) {
        case 1:
            x = monitor.get_x() - monitor.get_height() / 2;
            y = monitor.get_y() - monitor.get_width() / 2;
            break;

        case 2:
            x = monitor.get_x() - monitor.get_width() / 2;
            y = monitor.get_y() - monitor.get_height() / 2;
            break;

        case 3:
            x = monitor.get_x() + monitor.get_height() / 2;
            y = monitor.get_y() + monitor.get_width() / 2;
            break;

        default:
            x = monitor.get_x() + monitor.get_width() / 2;
            y = monitor.get_y() + monitor.get_height() / 2;
            break;
    }

    hyprMessage(`dispatch hl.dsp.cursor.move({x=${x},y=${y}})`);
};
