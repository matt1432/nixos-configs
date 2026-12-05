import { Accessor, createBinding, createRoot } from 'ags';
import { Gtk } from 'ags/gtk4';
import app from 'ags/gtk4/app';
import { idle } from 'ags/time';
import AstalTray from 'gi://AstalTray';
import Gio from 'gi://Gio';

import { pointer } from '../../../lib/widgets';

const SKIP_ITEMS = ['.spotify-wrapped'];

const TrayItem = (item: AstalTray.TrayItem, direction: Gtk.ArrowType) => {
    if (item.iconThemePath) {
        app.add_icons(item.iconThemePath);
    }

    return (
        <revealer
            transitionType={Gtk.RevealerTransitionType.SLIDE_RIGHT}
            revealChild={false}
        >
            <menubutton
                class="tray-item"
                direction={direction}
                // Keeps the button square so its hover background stays a circle
                valign={Gtk.Align.CENTER}
                cursor={pointer}
                menuModel={createBinding(item, 'menuModel')}
                tooltipMarkup={createBinding(item, 'tooltipMarkup')}
                $={(self) => {
                    self.insert_action_group('dbusmenu', item.actionGroup);

                    item.connect('notify::action-group', () => {
                        self.insert_action_group('dbusmenu', item.actionGroup);
                    });

                    self.set_child(
                        (
                            <image
                                // Gtk.Image accepts null, its typing doesn't
                                gicon={
                                    createBinding(
                                        item,
                                        'gicon',
                                    ) as Accessor<Gio.Icon>
                                }
                            />
                        ) as Gtk.Image,
                    );
                }}
            />
        </revealer>
    ) as Gtk.Revealer;
};

export default ({
    direction = Gtk.ArrowType.DOWN,
}: { direction?: Gtk.ArrowType } = {}) => {
    const tray = AstalTray.get_default();

    const itemMap = new Map<
        string,
        { widget: Gtk.Revealer; dispose: () => void }
    >();

    return (
        <box
            class="bar-item system-tray"
            visible={createBinding(tray, 'items').as(
                (items) => items.length !== 0,
            )}
            $={(self) => {
                const addItem = (id: string) => {
                    const item = tray.get_item(id);

                    if (
                        !item ||
                        itemMap.has(id) ||
                        SKIP_ITEMS.includes(item.get_title() ?? '')
                    ) {
                        return;
                    }

                    let dispose = () => {};
                    const widget = createRoot((d) => {
                        dispose = d;

                        return TrayItem(item, direction);
                    });

                    itemMap.set(id, { widget, dispose });

                    self.append(widget);

                    idle(() => {
                        widget.set_reveal_child(true);
                    });
                };

                tray.get_items().forEach((item) => {
                    addItem(item.itemId);
                });

                tray.connect('item-added', (_, id: string) => {
                    addItem(id);
                });

                tray.connect('item-removed', (_, id: string) => {
                    const entry = itemMap.get(id);

                    if (!entry) {
                        return;
                    }

                    itemMap.delete(id);
                    entry.widget.set_reveal_child(false);

                    setTimeout(() => {
                        self.remove(entry.widget);
                        entry.dispose();
                    }, 1000);
                });
            }}
        />
    );
};
