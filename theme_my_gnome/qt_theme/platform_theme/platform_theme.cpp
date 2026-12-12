#include "platform_theme.h"

#include <QApplication>
#include <QDBusConnection>
#include <QDBusMessage>
#include <QFileInfo>
#include <QFileSystemWatcher>
#include <QIcon>
#include <QLibraryInfo>
#include <QMenu>
#include <QMenuBar>
#include <QSettings>
#include <QStandardPaths>
#include <QStyle>
#include <QTimer>
#include <QToolBar>
#include <QWidget>
#include <dlfcn.h>
#if QT_VERSION >= QT_VERSION_CHECK(6, 0, 0)
#include "../symbolic_icon_engine/symbolic_icon_engine.h"
#endif
#include <qpa/qplatformdialoghelper.h>
#include <qpa/qplatformthemefactory_p.h>
#include <qpa/qwindowsysteminterface.h>

namespace {

const QStringList STYLES = {QStringLiteral("ThemeMyGnome"), QStringLiteral("Fusion")};
/** Writes of the file come in bursts (a new file, then its rename): one reload after they settle. */
constexpr int RELOAD_DELAY_MS = 120;
/** How long the first file dialog waits for the portal to say it draws them, at most. */
constexpr int PORTAL_ANSWER_MS = 3000;

/**
 * KDE's QML apps (System Settings, System Monitor, Easy Effects) draw with KDE's Qt Quick style, which draws with this
 * library's style and takes the scheme's colors and icons, only when Plasma's platform theme asks for it: this one
 * asks for it too, when it is installed and the app has not chosen another. Without it they fall back on Qt Quick's
 * Fusion, which has no hover in lists and leaves symbolic icons dark.
 */
void useKdeQuickStyle()
{
    if (!qEnvironmentVariableIsEmpty("QT_QUICK_CONTROLS_STYLE"))
        return;
#if QT_VERSION >= QT_VERSION_CHECK(6, 0, 0)
    const QString style = QLibraryInfo::path(QLibraryInfo::QmlImportsPath) + QLatin1String("/org/kde/desktop");
#else
    const QString style = QLibraryInfo::location(QLibraryInfo::Qml2ImportsPath) + QLatin1String("/QtQuick/Controls.2/org.kde.desktop");
#endif
    if (QFileInfo::exists(style))
        qputenv("QT_QUICK_CONTROLS_STYLE", "org.kde.desktop");
}

/**
 * Where icons the icon theme lacks come from. KDE apps ask for many that only Breeze has, and on Plasma KDE recolors
 * Breeze's dark ones for dark schemes; here nothing does, so dark schemes fall back on Breeze Dark's light icons.
 */
QString fallbackIconTheme(bool dark)
{
    const QString breeze = dark ? QStringLiteral("breeze-dark") : QStringLiteral("breeze");
    for (const QString &directory : QIcon::themeSearchPaths()) {
        if (QFileInfo::exists(directory + QLatin1Char('/') + breeze + QLatin1String("/index.theme")))
            return breeze;
    }
    return QStringLiteral("hicolor");
}

} // namespace

PlatformTheme::PlatformTheme()
    : m_scheme(SchemeFile::read(SchemeFile::path()))
{
    useKdeQuickStyle();
    // Windows take their alpha channel when Qt makes them, before any style sees them: they are made translucent
    // as they are built, which this theme, built before any window, sees.
    if ((m_scheme.valid && m_scheme.opacity < 100 && !m_scheme.isOpaqueApp()) || isKrita())
        QCoreApplication::instance()->installEventFilter(this);
    // The theme is made while the application is being built, before it has an event loop to watch files with.
    QMetaObject::invokeMethod(this, [this] { watch(); }, Qt::QueuedConnection);
}

PlatformTheme::~PlatformTheme() = default;

bool PlatformTheme::eventFilter(QObject *object, QEvent *event)
{
    if (isKrita() && m_scheme.valid && event->type() == QEvent::Show && object->inherits("KisMainWindow")
        && !object->property("_themeMyGnomeKritaInitialized").toBool()) {
        object->setProperty("_themeMyGnomeKritaInitialized", true);
        // Krita selects its own theme while constructing each main window, after Qt loaded our palette.
        QMetaObject::invokeMethod(this, [this] { updateKrita(); }, Qt::QueuedConnection);
    }
    if (!m_scheme.valid || m_scheme.opacity >= 100 || m_scheme.isOpaqueApp())
        return false;
    if (!object->isWidgetType() || (event->type() != QEvent::Create && event->type() != QEvent::ParentChange))
        return false;
    auto *widget = static_cast<QWidget *>(object);
    const bool ours = widget->property(TRANSLUCENT_PROPERTY).toBool();
    const Qt::WindowType type = widget->windowType();
    if (event->type() == QEvent::Create) {
        // Sent while the window is being built: what it is, but not yet what kind of widget.
        if (widget->isWindow() && (type == Qt::Window || type == Qt::Dialog) && !widget->testAttribute(Qt::WA_TranslucentBackground)) {
            widget->setAttribute(Qt::WA_TranslucentBackground);
            widget->setProperty(TRANSLUCENT_PROPERTY, true);
        }
    } else if (ours && !widget->isWindow()) {
        // A widget built on its own and then put in another is no window.
        widget->setAttribute(Qt::WA_TranslucentBackground, false);
        widget->setProperty(TRANSLUCENT_PROPERTY, QVariant());
    }
    return false;
}

bool PlatformTheme::isKrita()
{
    return QFileInfo(QCoreApplication::applicationFilePath()).fileName().compare(QLatin1String("krita"), Qt::CaseInsensitive) == 0;
}

void PlatformTheme::updateKrita() const
{
    // Krita can select Breeze after Qt loads the platform theme. Breeze keeps a separate header
    // palette for the menu bar and toolbars, so use the style that reads the extension's palette.
    if (QApplication::style()->inherits("Breeze::Style")
        || QApplication::style()->objectName().compare(QLatin1String("Breeze"), Qt::CaseInsensitive) == 0)
        QApplication::setStyle(STYLES.constFirst());

    const QString config = QStandardPaths::writableLocation(QStandardPaths::GenericConfigLocation) + QLatin1String("/kdeglobals");
    // QSettings maps an INI [General] section to its root group.
    const QString name = QSettings(config, QSettings::IniFormat).value(QStringLiteral("ColorScheme")).toString();
    QString schemePath;
    if (name.startsWith(QLatin1String("ThemeMyGnome-")) && !name.contains(QLatin1Char('/'))) {
        schemePath = QStandardPaths::locate(QStandardPaths::GenericDataLocation,
            QStringLiteral("color-schemes/") + name + QLatin1String(".colors"));
        if (!schemePath.isEmpty())
            qApp->setProperty("KDE_COLOR_SCHEME_PATH", schemePath);
    }

    // Krita caches recolored icons separately from Qt and clears them before changing its own theme.
    using ClearIconCache = void (*)();
    const auto clearIcons = reinterpret_cast<ClearIconCache>(dlsym(RTLD_DEFAULT, "_ZN12KisIconUtils14clearIconCacheEv"));
    if (clearIcons)
        clearIcons();
    // KDE can install class palettes which take precedence over the application palette.
    QApplication::setPalette(m_scheme.palette, "QMenuBar");
    QApplication::setPalette(m_scheme.palette, "QMenu");
    QApplication::setPalette(m_scheme.palette, "QToolBar");
    QApplication::setPalette(m_scheme.palette, "KisSliderSpinBox");
    QApplication::setPalette(m_scheme.palette, "KisDoubleSliderSpinBox");
    QApplication::setPalette(m_scheme.palette);
    if (!schemePath.isEmpty()) {
        // Krita 6's QML controls read the scheme file and listen to this notifier.
        using NotifierInstance = QObject *(*)();
        const auto instance = reinterpret_cast<NotifierInstance>(dlsym(RTLD_DEFAULT, "_ZN17KisConfigNotifier8instanceEv"));
        if (QObject *notifier = instance ? instance() : nullptr) {
            if (notifier->metaObject()->indexOfSignal("signalColorThemeChanged(QString)") >= 0)
                QMetaObject::invokeMethod(notifier, "signalColorThemeChanged", Qt::DirectConnection, Q_ARG(QString, schemePath));
        }
    }
    // Krita explicitly sets palettes on its document area and refreshes its own icons and views in this slot.
    for (QWidget *window : QApplication::topLevelWidgets()) {
        if (window->inherits("KisMainWindow")) {
            window->setPalette(m_scheme.palette);
            for (QMenuBar *menu : window->findChildren<QMenuBar *>()) {
                menu->setProperty("_themeMyGnomeKritaMenuBar", true);
                menu->setPalette(m_scheme.palette);
            }
            for (QMenu *menu : window->findChildren<QMenu *>())
                menu->setPalette(m_scheme.palette);
            for (QToolBar *bar : window->findChildren<QToolBar *>())
                bar->setPalette(m_scheme.palette);
            for (QWidget *child : window->findChildren<QWidget *>()) {
                if (child->inherits("KisSliderSpinBox") || child->inherits("KisDoubleSliderSpinBox"))
                    child->setPalette(m_scheme.palette);
            }
            QMetaObject::invokeMethod(window, "updateTheme", Qt::DirectConnection);
            // Krita emits this separately from updateTheme(). The welcome page uses it to
            // regenerate text styles and icons when switching between dark and light schemes.
            if (window->metaObject()->indexOfSignal("themeChanged()") >= 0)
                QMetaObject::invokeMethod(window, "themeChanged", Qt::DirectConnection);
        }
    }
}

const QPalette *PlatformTheme::palette(Palette type) const
{
    if (type == SystemPalette && m_scheme.valid)
        return &m_scheme.palette;
    return QGenericUnixTheme::palette(type);
}

void PlatformTheme::loadFonts() const
{
    if (m_fontsLoaded)
        return;
    m_fontsLoaded = true;
    // Made from a family, not from the application's font, which Qt is about to ask this theme for.
    auto parse = [](const QString &text, QScopedPointer<QFont> &font) {
        QFont parsed{QString()};
        font.reset(!text.isEmpty() && parsed.fromString(text) ? new QFont(parsed) : nullptr);
    };
    parse(m_scheme.generalFont, m_generalFont);
    parse(m_scheme.fixedFont, m_fixedFont);
}

const QFont *PlatformTheme::font(Font type) const
{
    loadFonts();
    if (type == FixedFont && m_fixedFont)
        return m_fixedFont.data();
    if (type != FixedFont && m_generalFont)
        return m_generalFont.data();
    return QGenericUnixTheme::font(type);
}

QVariant PlatformTheme::themeHint(ThemeHint hint) const
{
    switch (hint) {
    case StyleNames:
        return STYLES;
    case SystemIconThemeName:
        return m_scheme.iconTheme.isEmpty() ? QGenericUnixTheme::themeHint(hint) : QVariant(m_scheme.iconTheme);
    case SystemIconFallbackThemeName:
        return fallbackIconTheme(m_scheme.dark);
    case DialogButtonBoxLayout:
        return QPlatformDialogHelper::GnomeLayout;
    case KeyboardScheme:
        return GnomeKeyboardScheme;
    default:
        return QGenericUnixTheme::themeHint(hint);
    }
}

#if QT_VERSION >= QT_VERSION_CHECK(6, 5, 0)
Qt::ColorScheme PlatformTheme::colorScheme() const
{
    if (!m_scheme.valid)
        return QGenericUnixTheme::colorScheme();
    return m_scheme.dark ? Qt::ColorScheme::Dark : Qt::ColorScheme::Light;
}
#endif

bool PlatformTheme::usePlatformNativeDialog(DialogType type) const
{
    if (QPlatformTheme *dialogs = fileDialogs(type))
        return dialogs->usePlatformNativeDialog(type);
    return QGenericUnixTheme::usePlatformNativeDialog(type);
}

QPlatformDialogHelper *PlatformTheme::createPlatformDialogHelper(DialogType type) const
{
    if (QPlatformTheme *dialogs = fileDialogs(type)) {
        if (dialogs == portal())
            awaitPortal();
        return dialogs->createPlatformDialogHelper(type);
    }
    return QGenericUnixTheme::createPlatformDialogHelper(type);
}

bool PlatformTheme::isPortalBackend()
{
    return QFileInfo(QCoreApplication::applicationFilePath()).fileName().startsWith(QLatin1String("xdg-desktop-portal"));
}

QPlatformTheme *PlatformTheme::fileDialogs(DialogType type) const
{
    if (type != FileDialog)
        return nullptr;
    if (!isPortalBackend())
        return portal();
    // A portal backend drawing a dialog for an app must not ask the portal for one: it would ask itself, and the
    // app would wait for ever. KDE's portal draws its dialogs with KDE's own file dialog, as on Plasma.
    if (!m_kdeTried) {
        m_kdeTried = true;
        m_kde.reset(QPlatformThemeFactory::create(QStringLiteral("kde")));
    }
    return m_kde.data();
}

#if QT_VERSION >= QT_VERSION_CHECK(6, 0, 0)
QIconEngine *PlatformTheme::createIconEngine(const QString &iconName) const
{
    // KDE apps draw icons through KDE's icon loader (its "KIconEngine" theme), which recolors them itself.
    if (!iconName.endsWith(QLatin1String("-symbolic")) || SymbolicIconEngine::isLooking() || QIcon::themeName() == QLatin1String("KIconEngine"))
        return QGenericUnixTheme::createIconEngine(iconName);
    return new SymbolicIconEngine(iconName);
}
#endif

void PlatformTheme::awaitPortal() const
{
    if (m_portalAnswered)
        return;
    m_portalAnswered = true;
    // Qt asks the portal for its file dialogs' version when it starts using it, and until the answer arrives draws
    // GTK's dialog inside the app instead: the first dialog of every app. The same question asked here, waiting for
    // its answer, comes back after Qt's (the bus answers in order), which is then handed over before Qt chooses.
    QDBusMessage question = QDBusMessage::createMethodCall(QStringLiteral("org.freedesktop.portal.Desktop"),
        QStringLiteral("/org/freedesktop/portal/desktop"), QStringLiteral("org.freedesktop.DBus.Properties"), QStringLiteral("Get"));
    question << QStringLiteral("org.freedesktop.portal.FileChooser") << QStringLiteral("version");
    QDBusConnection::sessionBus().call(question, QDBus::Block, PORTAL_ANSWER_MS);
    for (int round = 0; round < 3; ++round)
        QCoreApplication::processEvents(QEventLoop::ExcludeUserInputEvents);
}

QPlatformTheme *PlatformTheme::portal() const
{
    if (!m_portalTried) {
        m_portalTried = true;
        m_portal.reset(QPlatformThemeFactory::create(QStringLiteral("xdgdesktopportal")));
    }
    return m_portal.data();
}

void PlatformTheme::watch()
{
    const QString path = SchemeFile::path();
    m_watcher = new QFileSystemWatcher(this);
    // The extension replaces the file whole: the folder tells when a new one arrives.
    m_watcher->addPath(QFileInfo(path).absolutePath());
    if (QFileInfo::exists(path))
        m_watcher->addPath(path);
    auto *timer = new QTimer(this);
    timer->setSingleShot(true);
    timer->setInterval(RELOAD_DELAY_MS);
    connect(timer, &QTimer::timeout, this, &PlatformTheme::reload);
    connect(m_watcher, &QFileSystemWatcher::directoryChanged, timer, qOverload<>(&QTimer::start));
    connect(m_watcher, &QFileSystemWatcher::fileChanged, timer, qOverload<>(&QTimer::start));
}

void PlatformTheme::followKdeScheme() const
{
    // KDE apps take their palette from KDE's color scheme when they start, and Qt keeps it: when it is the one this
    // extension writes, the app follows the new look too, while an app that chose its own theme keeps it.
    const QString kdeScheme = qApp->property("KDE_COLOR_SCHEME_PATH").toString();
    if (QFileInfo(kdeScheme).fileName().startsWith(QLatin1String("ThemeMyGnome-")))
        QApplication::setPalette(m_scheme.palette);
}

void PlatformTheme::reload()
{
    const QString path = SchemeFile::path();
    if (QFileInfo::exists(path) && !m_watcher->files().contains(path))
        m_watcher->addPath(path);
    QtScheme scheme = SchemeFile::read(path);
    if (!scheme.valid)
        return;
    m_scheme = scheme;
    m_fontsLoaded = false;
    followKdeScheme();
#if QT_VERSION >= QT_VERSION_CHECK(6, 0, 0)
    // Qt asks the theme again for its palette, fonts and icons, and tells every window.
    QWindowSystemInterface::handleThemeChange();
#else
    // Qt 5 only tells the windows: the palette, fonts and icons are set here.
    if (!m_scheme.iconTheme.isEmpty())
        QIcon::setThemeName(m_scheme.iconTheme);
    if (const QFont *general = font(SystemFont))
        QApplication::setFont(*general);
    QApplication::setPalette(m_scheme.palette);
    QWindowSystemInterface::handleThemeChange(nullptr);
#endif
    if (isKrita())
        updateKrita();
}
