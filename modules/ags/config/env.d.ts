declare const SRC: string;

declare module 'inline:*' {
    const content: string;

    export default content;
}

declare module '*.scss' {
    const content: string;

    export default content;
}

declare module '*.blp' {
    const content: string;

    export default content;
}

declare module '*.css' {
    const content: string;

    export default content;
}

// ts-for-gir 5.6 doesn't type the signals of GObject interfaces
declare module 'gi://Gio?version=2.0' {
    namespace Gio {
        interface ListModel {
            connect<K extends keyof ListModel.SignalSignatures>(
                signal: K,
                callback: GObject.SignalCallback<
                    this,
                    ListModel.SignalSignatures[K]
                >,
            ): number;
        }
    }
}
