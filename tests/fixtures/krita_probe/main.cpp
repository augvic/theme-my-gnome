#include <QApplication>
#include <QMainWindow>
#include <QMenuBar>
#include <QMenu>
#include <QToolBar>
#include <QSpinBox>
#include <QTimer>
#include <QFile>
#include <QTextStream>
#include <cstdio>
namespace KisIconUtils {
int clears = 0;
void clearIconCache() { ++clears; }
}
class KisConfigNotifier : public QObject {
    Q_OBJECT
public:
    static KisConfigNotifier *instance();
    int updates = 0;
    KisConfigNotifier() { connect(this, &KisConfigNotifier::signalColorThemeChanged, this, [this](const QString &) { ++updates; }); }
signals:
    void signalColorThemeChanged(const QString &filename);
};
KisConfigNotifier *KisConfigNotifier::instance() { static KisConfigNotifier notifier; return &notifier; }
class KisMainWindow : public QMainWindow {
    Q_OBJECT
public:
    int updates = 0;
    int themeChanges = 0;
    KisMainWindow() {
        connect(this, &KisMainWindow::themeChanged, this, [this] { ++themeChanges; });
    }
signals:
    void themeChanged();
private slots:
    void updateTheme() { ++updates; }
};
class KisDoubleSliderSpinBox : public QSpinBox {
    Q_OBJECT
public:
    using QSpinBox::QSpinBox;
};
int main(int argc, char **argv) {
    QApplication app(argc, argv);
    QPalette own = app.palette(); own.setColor(QPalette::Window, Qt::red); own.setColor(QPalette::Highlight, Qt::red); app.setPalette(own);
    KisMainWindow window;
    window.setPalette(own);
    window.menuBar()->setPalette(own);
    auto *menu = window.menuBar()->addMenu("Test"); menu->setPalette(own);
    auto *bar = window.addToolBar("Test"); bar->setPalette(own);
    auto *slider = new KisDoubleSliderSpinBox(bar); slider->setPalette(own); bar->addWidget(slider);
    window.show();
    auto printState = [&](const char *name) {
        std::printf("%s %s %s %s %s %s %s %d %d %d %d\n", name,
            qPrintable(app.palette().color(QPalette::Window).name()),
            qPrintable(window.palette().color(QPalette::Window).name()),
            qPrintable(window.menuBar()->palette().color(QPalette::Window).name()),
            qPrintable(bar->palette().color(QPalette::Window).name()),
            qPrintable(menu->palette().color(QPalette::Highlight).name()),
            qPrintable(slider->palette().color(QPalette::Highlight).name()),
            window.updates, window.themeChanges, KisConfigNotifier::instance()->updates, KisIconUtils::clears);
    };
    QTimer::singleShot(400, [&] {
        printState("startup");
        QFile file(qgetenv("THEME_MY_GNOME_QT_CONFIG"));
        if (!file.open(QIODevice::WriteOnly | QIODevice::Truncate)) { app.exit(1); return; }
        QByteArray colors; for (int i = 0; i < 21; ++i) { if (i) colors += ", "; colors += "#abcdef"; }
        file.write("[Palette]\nactive=" + colors + "\ninactive=" + colors + "\ndisabled=" + colors + "\n[Windows]\nopaque_apps=krita\n"); file.close();
    });
    QTimer::singleShot(1200, [&] { printState("reload"); app.quit(); });
    return app.exec();
}
#include "main.moc"
