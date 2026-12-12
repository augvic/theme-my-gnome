#pragma once

#include <QObject>
#include <QScopedPointer>
#include <QtGlobal>

#if QT_VERSION >= QT_VERSION_CHECK(6, 0, 0)
#include <QtGui/private/qgenericunixtheme_p.h>
#else
#include <QtThemeSupport/private/qgenericunixthemes_p.h>
#endif

#include "../scheme_file/scheme_file.h"

class QFileSystemWatcher;

/**
 * Theme My GNOME as Qt's platform theme (QT_QPA_PLATFORMTHEME=thememygnome): Qt apps take the color scheme's palette,
 * the fonts, the icon theme and the flat style from what the extension wrote, and change the moment it writes again.
 * File dialogs are the desktop portal's, as GNOME's own apps use.
 */
class PlatformTheme : public QObject, public QGenericUnixTheme {
    Q_OBJECT

public:
    PlatformTheme();
    ~PlatformTheme() override;

    const QPalette *palette(Palette type = SystemPalette) const override;
    const QFont *font(Font type = SystemFont) const override;
    QVariant themeHint(ThemeHint hint) const override;
#if QT_VERSION >= QT_VERSION_CHECK(6, 5, 0)
    Qt::ColorScheme colorScheme() const override;
#endif
    bool usePlatformNativeDialog(DialogType type) const override;
    QPlatformDialogHelper *createPlatformDialogHelper(DialogType type) const override;
#if QT_VERSION >= QT_VERSION_CHECK(6, 0, 0)
    QIconEngine *createIconEngine(const QString &iconName) const override;
#endif

protected:
    bool eventFilter(QObject *object, QEvent *event) override;

private:
    void watch();
    void reload();
    void followKdeScheme() const;
    void updateKrita() const;
    static bool isKrita();
    QPlatformTheme *portal() const;
    void awaitPortal() const;
    QPlatformTheme *fileDialogs(DialogType type) const;
    static bool isPortalBackend();

    void loadFonts() const;

    QtScheme m_scheme;
    mutable bool m_fontsLoaded = false;
    mutable QScopedPointer<QFont> m_generalFont;
    mutable QScopedPointer<QFont> m_fixedFont;
    QFileSystemWatcher *m_watcher = nullptr;
    mutable QScopedPointer<QPlatformTheme> m_portal;
    mutable bool m_portalTried = false;
    mutable bool m_portalAnswered = false;
    mutable QScopedPointer<QPlatformTheme> m_kde;
    mutable bool m_kdeTried = false;
};
