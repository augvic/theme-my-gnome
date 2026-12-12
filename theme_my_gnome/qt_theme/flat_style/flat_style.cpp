#include "flat_style.h"

#include <QAbstractButton>
#include <QAbstractScrollArea>
#include <QAbstractSlider>
#include <QAbstractSpinBox>
#include <QApplication>
#include <QComboBox>
#include <QDialog>
#include <QFileInfo>
#include <QMainWindow>
#include <QMenu>
#include <QPainter>
#include <QPainterPath>
#include <QPaintEvent>
#include <QStyleFactory>
#include <QStyleOption>
#include <QTabBar>

namespace {

/** Layers of the scheme's text over what is behind, as libadwaita draws its buttons. */
constexpr qreal BUTTON = 0.10;
constexpr qreal BUTTON_HOVER = 0.15;
constexpr qreal BUTTON_PRESSED = 0.25;
constexpr qreal BUTTON_CHECKED = 0.20;
constexpr qreal FLAT_HOVER = 0.08;
constexpr qreal FLAT_PRESSED = 0.16;
constexpr qreal FIELD = 0.08;
constexpr qreal LINE = 0.12;
constexpr qreal ROW_HOVER = 0.08;
constexpr qreal SCROLL_HANDLE = 0.35;
constexpr qreal SCROLL_HANDLE_HOVER = 0.50;
constexpr qreal SCROLL_HANDLE_PRESSED = 0.65;
constexpr int SCROLL_BAR_WIDTH = 10;
constexpr int SCROLL_HANDLE_MINIMUM = 36;
constexpr int INDICATOR_SIZE = 16;
/**
 * How much of their own opacity lists, fields and panels keep in a translucent window: enough to stand apart from
 * its background, little enough that the blurred desktop still shows through, as the Kvantum theme did.
 */
constexpr qreal TRANSLUCENT_LAYER = 0.4;

QPalette translucentPalette(QPalette palette)
{
    for (const auto group : {QPalette::Active, QPalette::Inactive, QPalette::Disabled}) {
        for (const auto role : {QPalette::Window, QPalette::Base, QPalette::AlternateBase}) {
            QColor color = palette.color(group, role);
            color.setAlphaF(TRANSLUCENT_LAYER);
            palette.setColor(group, role, color);
        }
    }
    return palette;
}

QColor layer(QColor color, qreal alpha)
{
    color.setAlphaF(alpha);
    return color;
}

QColor ink(const QStyleOption *option, QPalette::ColorRole role = QPalette::ButtonText)
{
    return option->palette.color(QPalette::Active, role);
}

bool isEnabled(const QStyleOption *option)
{
    return option->state & QStyle::State_Enabled;
}

/** Disabled controls are drawn at half strength. */
qreal strength(const QStyleOption *option)
{
    return isEnabled(option) ? 1.0 : 0.5;
}

void fillRounded(QPainter *painter, const QRectF &rect, qreal radius, const QColor &color)
{
    painter->save();
    painter->setRenderHint(QPainter::Antialiasing);
    painter->setPen(Qt::NoPen);
    painter->setBrush(color);
    painter->drawRoundedRect(rect, radius, radius);
    painter->restore();
}

void strokeRounded(QPainter *painter, const QRectF &rect, qreal radius, const QColor &color, qreal width)
{
    painter->save();
    painter->setRenderHint(QPainter::Antialiasing);
    painter->setPen(QPen(color, width));
    painter->setBrush(Qt::NoBrush);
    const qreal inset = width / 2;
    painter->drawRoundedRect(rect.adjusted(inset, inset, -inset, -inset), radius, radius);
    painter->restore();
}

bool isHorizontal(const QStyleOptionProgressBar *bar)
{
#if QT_VERSION >= QT_VERSION_CHECK(6, 0, 0)
    return bar->state & QStyle::State_Horizontal;
#else
    return bar->orientation == Qt::Horizontal;
#endif
}

} // namespace

FlatStyle::FlatStyle()
    : QProxyStyle(QStyleFactory::create(QStringLiteral("Fusion")))
    , m_scheme(SchemeFile::read(SchemeFile::path()))
{
    setObjectName(QStringLiteral("ThemeMyGnome"));
}

void FlatStyle::reload()
{
    QtScheme scheme = SchemeFile::read(SchemeFile::path());
    if (!scheme.valid)
        return;
    m_scheme = scheme;
    for (QWidget *window : std::as_const(m_translucent)) {
        if (m_ownPalette.contains(window))
            window->setPalette(translucentPalette(QApplication::palette(window)));
        window->update();
    }
}

void FlatStyle::polish(QApplication *application)
{
    QProxyStyle::polish(application);
    // The platform theme changes the application's palette when the extension writes a new look.
    application->installEventFilter(this);
}

void FlatStyle::unpolish(QApplication *application)
{
    application->removeEventFilter(this);
    QProxyStyle::unpolish(application);
}

QPalette FlatStyle::standardPalette() const
{
    return m_scheme.valid ? m_scheme.palette : QProxyStyle::standardPalette();
}

bool FlatStyle::isTranslucent() const
{
    return m_scheme.valid && m_scheme.opacity < 100 && !m_scheme.isOpaqueApp();
}

bool FlatStyle::isPopup(const QWidget *widget)
{
    return qobject_cast<const QMenu *>(widget) != nullptr || widget->inherits("QComboBoxPrivateContainer") || widget->inherits("QTipLabel");
}

QColor FlatStyle::popupBackground(const QColor &color, const QWidget *widget) const
{
    // Only popups that were made translucent before Qt made their window: others have no alpha channel to show.
    if (!isTranslucent() || widget == nullptr || !widget->window()->testAttribute(Qt::WA_TranslucentBackground))
        return color;
    // At the scheme's opacity whatever the palette holds: a popup inherits the see-through window's light layer.
    QColor glass = color;
    if (glass.alpha() > 0)
        glass.setAlphaF(m_scheme.opacity / 100.0);
    return glass;
}

bool FlatStyle::wantsTranslucency(const QWidget *widget) const
{
    if (!m_scheme.valid || m_scheme.opacity >= 100 || !widget->isWindow())
        return false;
    const Qt::WindowType type = widget->windowType();
    if (type != Qt::Window && type != Qt::Dialog)
        return false;
    // Only the windows the platform theme made translucent while they were built: a window takes its alpha channel
    // then, before this style sees it.
    return widget->property(TRANSLUCENT_PROPERTY).toBool() && !m_scheme.isOpaqueApp();
}

void FlatStyle::polish(QWidget *widget)
{
    QProxyStyle::polish(widget);
    // Rounded menus: their corners show what is behind. In a translucent scheme, menus, combo box lists and tooltips
    // let the desktop show through as the windows do: each takes its alpha channel before Qt makes its window.
    if (!widget->testAttribute(Qt::WA_WState_Created) && (qobject_cast<QMenu *>(widget) || (isTranslucent() && isPopup(widget))))
        widget->setAttribute(Qt::WA_TranslucentBackground);
    // A combo box's list draws its items on the popup's own background, as a menu does. Qt fills each item with the
    // window color first, taken from the application's menu palette unless the list has its own: the list's own is
    // transparent, so the items do not hide the see-through popup again.
    if (isTranslucent() && widget->parentWidget() != nullptr && widget->parentWidget()->inherits("QComboBoxPrivateContainer")) {
        if (auto *view = qobject_cast<QAbstractScrollArea *>(widget)) {
            view->viewport()->setAutoFillBackground(false);
            QPalette palette = view->palette();
            for (const auto group : {QPalette::Active, QPalette::Inactive, QPalette::Disabled})
                palette.setColor(group, QPalette::Window, Qt::transparent);
            view->setPalette(palette);
        }
    }
    if (qobject_cast<QAbstractButton *>(widget) || qobject_cast<QComboBox *>(widget) || qobject_cast<QAbstractSpinBox *>(widget)
        || qobject_cast<QTabBar *>(widget) || qobject_cast<QAbstractSlider *>(widget) || qobject_cast<QAbstractScrollArea *>(widget))
        widget->setAttribute(Qt::WA_Hover);
}

void FlatStyle::unpolish(QWidget *widget)
{
    m_translucent.remove(widget);
    QProxyStyle::unpolish(widget);
}

bool FlatStyle::eventFilter(QObject *object, QEvent *event)
{
    switch (event->type()) {
    case QEvent::Show:
        // Decided when a window is shown, not when polished: a widget is often polished before it is put in another.
        if (auto *widget = qobject_cast<QWidget *>(object); widget != nullptr && !m_translucent.contains(widget) && wantsTranslucency(widget)) {
            m_translucent.insert(widget);
            // Lists and panels let the window show through, unless the app chose the window's colors itself.
            if (!widget->testAttribute(Qt::WA_SetPalette)) {
                widget->setPalette(translucentPalette(widget->palette()));
                m_ownPalette.insert(widget);
            }
            connect(widget, &QObject::destroyed, this, [this, widget] {
                m_translucent.remove(widget);
                m_ownPalette.remove(widget);
            });
        }
        break;
    case QEvent::ParentChange:
        if (auto *widget = qobject_cast<QWidget *>(object); widget != nullptr && m_translucent.contains(widget) && !widget->isWindow()) {
            m_translucent.remove(widget);
            if (m_ownPalette.remove(widget))
                widget->setPalette(QPalette());
        }
        break;
    case QEvent::Paint:
        if (auto *widget = qobject_cast<QWidget *>(object); widget != nullptr && m_translucent.contains(widget) && widget->isWindow())
            paintWindowBackground(widget, static_cast<QPaintEvent *>(event)->rect());
        break;
    case QEvent::ApplicationPaletteChange:
        if (object == qApp)
            reload();
        break;
    default:
        break;
    }
    return QProxyStyle::eventFilter(object, event);
}

void FlatStyle::paintWindowBackground(QWidget *window, const QRect &area) const
{
    QPainter painter(window);
    painter.setCompositionMode(QPainter::CompositionMode_Source);
    // The scheme's own background: the window's palette carries only a light layer of it, for its panels.
    QColor background = m_scheme.palette.color(QPalette::Active, QPalette::Window);
    background.setAlphaF(m_scheme.opacity / 100.0);
    painter.fillRect(area, background);
}

void FlatStyle::drawButtonPanel(const QStyleOption *option, QPainter *painter, bool flat, bool accent) const
{
    const State state = option->state;
    const bool pressed = state & (State_Sunken | State_On);
    const bool hovered = (state & State_MouseOver) && isEnabled(option);
    const QRectF rect = QRectF(option->rect).adjusted(1, 1, -1, -1);
    const qreal radius = m_scheme.radius;
    QColor color;
    if (accent) {
        color = option->palette.color(QPalette::Active, QPalette::Highlight);
        if (pressed)
            color = color.darker(115);
        else if (hovered)
            color = color.lighter(108);
        color.setAlphaF(color.alphaF() * strength(option));
    } else {
        qreal level = flat ? 0 : BUTTON;
        if (state & State_Sunken)
            level = flat ? FLAT_PRESSED : BUTTON_PRESSED;
        else if (state & State_On)
            level = flat ? FLAT_PRESSED : BUTTON_CHECKED;
        else if (hovered)
            level = flat ? FLAT_HOVER : BUTTON_HOVER;
        if (level == 0)
            return;
        color = layer(ink(option), level * strength(option));
    }
    fillRounded(painter, rect, radius, color);
    drawFocusRing(option, painter, option->rect, radius);
}

void FlatStyle::drawFieldPanel(const QStyleOption *option, QPainter *painter, const QRect &rect) const
{
    const qreal radius = m_scheme.radius;
    fillRounded(painter, QRectF(rect).adjusted(1, 1, -1, -1), radius, layer(ink(option, QPalette::Text), FIELD * strength(option)));
    if ((option->state & State_HasFocus) && isEnabled(option))
        strokeRounded(painter, QRectF(rect).adjusted(1, 1, -1, -1), radius, option->palette.color(QPalette::Active, QPalette::Highlight), 2);
}

void FlatStyle::drawFocusRing(const QStyleOption *option, QPainter *painter, const QRect &rect, qreal radius) const
{
    // Only when the keyboard moved the focus, as GNOME shows it.
    if (!(option->state & State_HasFocus) || !(option->state & State_KeyboardFocusChange))
        return;
    QColor accent = option->palette.color(QPalette::Active, QPalette::Highlight);
    accent.setAlphaF(0.6);
    strokeRounded(painter, QRectF(rect), radius + 1, accent, 2);
}

void FlatStyle::drawCheck(const QStyleOption *option, QPainter *painter, bool radio) const
{
    const QRectF box = QRectF(option->rect).adjusted(1, 1, -1, -1);
    const bool on = option->state & State_On;
    const bool partial = option->state & State_NoChange;
    const qreal radius = radio ? box.width() / 2 : 4;
    painter->save();
    painter->setOpacity(painter->opacity() * strength(option));
    if (on || partial) {
        fillRounded(painter, box, radius, option->palette.color(QPalette::Active, QPalette::Highlight));
        const QColor mark = option->palette.color(QPalette::Active, QPalette::HighlightedText);
        painter->setRenderHint(QPainter::Antialiasing);
        if (radio) {
            painter->setPen(Qt::NoPen);
            painter->setBrush(mark);
            const qreal dot = box.width() * 0.2;
            painter->drawEllipse(box.center(), dot, dot);
        } else {
            painter->setPen(QPen(mark, 2, Qt::SolidLine, Qt::RoundCap, Qt::RoundJoin));
            if (partial) {
                painter->drawLine(QPointF(box.left() + box.width() * 0.28, box.center().y()), QPointF(box.right() - box.width() * 0.28, box.center().y()));
            } else {
                QPainterPath check;
                check.moveTo(box.left() + box.width() * 0.25, box.top() + box.height() * 0.52);
                check.lineTo(box.left() + box.width() * 0.43, box.top() + box.height() * 0.70);
                check.lineTo(box.left() + box.width() * 0.76, box.top() + box.height() * 0.32);
                painter->drawPath(check);
            }
        }
    } else {
        const bool hovered = option->state & State_MouseOver;
        strokeRounded(painter, box, radius, layer(ink(option, QPalette::Text), hovered ? 0.45 : 0.30), 2);
    }
    painter->restore();
}

void FlatStyle::drawPrimitive(PrimitiveElement element, const QStyleOption *option, QPainter *painter, const QWidget *widget) const
{
    switch (element) {
    case PE_PanelButtonCommand: {
        const auto *button = qstyleoption_cast<const QStyleOptionButton *>(option);
        const bool flat = button != nullptr && (button->features & QStyleOptionButton::Flat);
        const bool accent = button != nullptr && (button->features & QStyleOptionButton::DefaultButton) && !flat;
        drawButtonPanel(option, painter, flat, accent);
        return;
    }
    case PE_PanelButtonBevel:
        drawButtonPanel(option, painter, false, false);
        return;
    case PE_PanelButtonTool:
        drawButtonPanel(option, painter, option->state & State_AutoRaise, false);
        return;
    case PE_IndicatorButtonDropDown:
        drawButtonPanel(option, painter, option->state & State_AutoRaise, false);
        return;
    case PE_FrameButtonTool:
    case PE_FrameButtonBevel:
    case PE_FrameDefaultButton:
    case PE_FrameLineEdit:
    case PE_FrameMenu:
    case PE_FrameTabBarBase:
    case PE_FrameStatusBarItem:
        return;
    case PE_PanelLineEdit: {
        const auto *frame = qstyleoption_cast<const QStyleOptionFrame *>(option);
        if (frame != nullptr && frame->lineWidth > 0) {
            drawFieldPanel(option, painter, option->rect);
            return;
        }
        // A combo box's or spin box's own field is drawn with its box; an editor in a list sits on the list.
        const QWidget *parent = widget != nullptr ? widget->parentWidget() : nullptr;
        if (qobject_cast<const QComboBox *>(parent) || qobject_cast<const QAbstractSpinBox *>(parent))
            return;
        painter->fillRect(option->rect, option->palette.brush(QPalette::Base));
        return;
    }
    case PE_IndicatorCheckBox:
    case PE_IndicatorItemViewItemCheck:
        drawCheck(option, painter, false);
        return;
    case PE_IndicatorRadioButton:
        drawCheck(option, painter, true);
        return;
    case PE_FrameFocusRect:
        if (option->state & State_KeyboardFocusChange) {
            QColor accent = option->palette.color(QPalette::Active, QPalette::Highlight);
            accent.setAlphaF(0.6);
            strokeRounded(painter, QRectF(option->rect), m_scheme.radius / 2.0, accent, 2);
        }
        return;
    case PE_PanelItemViewItem:
        if ((option->state & State_MouseOver) && !(option->state & State_Selected))
            painter->fillRect(option->rect, layer(ink(option, QPalette::Text), ROW_HOVER));
        QProxyStyle::drawPrimitive(element, option, painter, widget);
        return;
    case PE_Frame:
    case PE_FrameDockWidget: {
        painter->save();
        painter->setPen(layer(ink(option, QPalette::WindowText), LINE));
        painter->setBrush(Qt::NoBrush);
        painter->drawRect(QRectF(option->rect).adjusted(0.5, 0.5, -0.5, -0.5));
        painter->restore();
        return;
    }
    case PE_FrameGroupBox:
    case PE_FrameTabWidget:
        strokeRounded(painter, QRectF(option->rect), m_scheme.radius + 2, layer(ink(option, QPalette::WindowText), LINE), 1);
        return;
    case PE_PanelMenu: {
        const QRectF rect = QRectF(option->rect);
        fillRounded(painter, rect, m_scheme.radius + 2, popupBackground(option->palette.color(QPalette::Window), widget));
        strokeRounded(painter, rect, m_scheme.radius + 2, layer(ink(option, QPalette::WindowText), LINE), 1);
        return;
    }
    case PE_PanelTipLabel:
        painter->fillRect(option->rect, popupBackground(option->palette.color(QPalette::ToolTipBase), widget));
        painter->save();
        painter->setPen(layer(ink(option, QPalette::ToolTipText), LINE));
        painter->drawRect(QRectF(option->rect).adjusted(0.5, 0.5, -0.5, -0.5));
        painter->restore();
        return;
    case PE_IndicatorToolBarSeparator: {
        painter->save();
        painter->setPen(layer(ink(option, QPalette::WindowText), LINE));
        const QRect rect = option->rect;
        if (option->state & State_Horizontal)
            painter->drawLine(rect.center().x(), rect.top() + 4, rect.center().x(), rect.bottom() - 4);
        else
            painter->drawLine(rect.left() + 4, rect.center().y(), rect.right() - 4, rect.center().y());
        painter->restore();
        return;
    }
    default:
        QProxyStyle::drawPrimitive(element, option, painter, widget);
    }
}

void FlatStyle::drawControl(ControlElement element, const QStyleOption *option, QPainter *painter, const QWidget *widget) const
{
    switch (element) {
    case CE_PushButtonBevel:
        proxy()->drawPrimitive(PE_PanelButtonCommand, option, painter, widget);
        if (const auto *button = qstyleoption_cast<const QStyleOptionButton *>(option); button != nullptr && (button->features & QStyleOptionButton::HasMenu)) {
            QStyleOption arrow = *option;
            const int size = pixelMetric(PM_MenuButtonIndicator, option, widget);
            arrow.rect = QRect(option->rect.right() - size - 4, option->rect.top(), size, option->rect.height());
            proxy()->drawPrimitive(PE_IndicatorArrowDown, &arrow, painter, widget);
        }
        return;
    case CE_PushButtonLabel:
        if (const auto *button = qstyleoption_cast<const QStyleOptionButton *>(option);
            button != nullptr && (button->features & QStyleOptionButton::DefaultButton) && !(button->features & QStyleOptionButton::Flat)) {
            QStyleOptionButton label = *button;
            label.palette.setColor(QPalette::ButtonText, option->palette.color(QPalette::Active, QPalette::HighlightedText));
            QProxyStyle::drawControl(element, &label, painter, widget);
            return;
        }
        break;
    case CE_ToolBar:
    case CE_MenuBarEmptyArea:
        // On the window's own background, opaque or translucent.
        return;
    case CE_MenuBarItem: {
        const auto *menuItem = qstyleoption_cast<const QStyleOptionMenuItem *>(option);
        if (menuItem == nullptr)
            break;
        QStyleOptionMenuItem plain = *menuItem;
        // Hovered items are selected in a menu bar that follows the mouse; some apps only say the mouse is over.
        const bool active = (option->state & (State_Selected | State_MouseOver)) && isEnabled(option);
        if (active && widget && widget->property("_themeMyGnomeKritaMenuBar").toBool()) {
            // The active menu follows the accent and its matching foreground, including on light schemes.
            painter->fillRect(option->rect, option->palette.brush(QPalette::Window));
            fillRounded(painter, QRectF(option->rect).adjusted(1, 2, -1, -2), m_scheme.radius,
                        option->palette.color(QPalette::Highlight));
            const int flags = Qt::AlignCenter | Qt::TextShowMnemonic
                | (styleHint(SH_UnderlineShortcut, option, widget) ? 0 : Qt::TextHideMnemonic);
            if (menuItem->icon.isNull())
                drawItemText(painter, option->rect, flags, option->palette, true, menuItem->text, QPalette::HighlightedText);
            else
                drawItemPixmap(painter, option->rect, Qt::AlignCenter, menuItem->icon.pixmap(pixelMetric(PM_SmallIconSize)));
            return;
        }
        plain.state &= ~(State_Selected | State_Sunken | State_MouseOver);
        // Fusion draws a line under each item: not in a flat menu bar.
        painter->save();
        painter->setClipRect(option->rect.adjusted(0, 0, 0, -1));
        QProxyStyle::drawControl(element, &plain, painter, widget);
        painter->restore();
        // Over Fusion's item, which paints its own background.
        if (active)
            fillRounded(painter, QRectF(option->rect).adjusted(1, 3, -1, -3), m_scheme.radius,
                        layer(ink(option, QPalette::WindowText), (option->state & State_Sunken) ? FLAT_PRESSED : BUTTON));
        return;
    }
    case CE_MenuItem: {
        const auto *menuItem = qstyleoption_cast<const QStyleOptionMenuItem *>(option);
        if (menuItem == nullptr)
            break;
        if (menuItem->menuItemType == QStyleOptionMenuItem::Separator) {
            painter->save();
            painter->setPen(layer(ink(option, QPalette::WindowText), LINE));
            const int y = option->rect.center().y();
            painter->drawLine(option->rect.left() + 6, y, option->rect.right() - 6, y);
            painter->restore();
            return;
        }
        QStyleOptionMenuItem plain = *menuItem;
        plain.state &= ~State_Selected;
        QProxyStyle::drawControl(element, &plain, painter, widget);
        if ((option->state & State_Selected) && isEnabled(option))
            fillRounded(painter, QRectF(option->rect).adjusted(2, 1, -2, -1), m_scheme.radius, layer(ink(option, QPalette::WindowText), BUTTON));
        return;
    }
    case CE_TabBarTabShape: {
        const bool selected = option->state & State_Selected;
        const bool hovered = (option->state & State_MouseOver) && isEnabled(option);
        if (selected || hovered)
            fillRounded(painter, QRectF(option->rect).adjusted(2, 2, -2, -2), m_scheme.radius, layer(ink(option, QPalette::WindowText), selected ? BUTTON_CHECKED : FLAT_HOVER));
        return;
    }
    case CE_HeaderSection:
    case CE_HeaderEmptyArea: {
        painter->fillRect(option->rect, option->palette.brush(QPalette::Base));
        painter->save();
        painter->setPen(layer(ink(option, QPalette::Text), LINE));
        const QRect rect = option->rect;
        painter->drawLine(rect.bottomLeft(), rect.bottomRight());
        if (element == CE_HeaderSection) {
            painter->drawLine(rect.right(), rect.top() + 4, rect.right(), rect.bottom() - 4);
            if (option->state & State_MouseOver)
                painter->fillRect(rect, layer(ink(option, QPalette::Text), ROW_HOVER));
        }
        painter->restore();
        return;
    }
    case CE_ProgressBarGroove:
        fillRounded(painter, QRectF(option->rect), m_scheme.radius, layer(ink(option, QPalette::WindowText), LINE));
        return;
    case CE_ProgressBarContents: {
        const auto *bar = qstyleoption_cast<const QStyleOptionProgressBar *>(option);
        if (bar == nullptr || bar->maximum == bar->minimum)
            break;
        const qreal done = qBound(0.0, qreal(bar->progress - bar->minimum) / (bar->maximum - bar->minimum), 1.0);
        if (done <= 0)
            return;
        QRectF rect = option->rect;
        const bool inverted = bar->invertedAppearance;
        if (isHorizontal(bar)) {
            const qreal width = rect.width() * done;
            rect = inverted ? QRectF(rect.right() - width, rect.top(), width, rect.height()) : QRectF(rect.left(), rect.top(), width, rect.height());
        } else {
            const qreal height = rect.height() * done;
            rect = inverted ? QRectF(rect.left(), rect.top(), rect.width(), height) : QRectF(rect.left(), rect.bottom() - height, rect.width(), height);
        }
        QColor accent = option->palette.color(QPalette::Active, QPalette::Highlight);
        accent.setAlphaF(strength(option));
        fillRounded(painter, rect, m_scheme.radius, accent);
        return;
    }
    default:
        break;
    }
    QProxyStyle::drawControl(element, option, painter, widget);
}

QRect FlatStyle::scrollBarRect(const QStyleOptionComplex *option, SubControl subControl) const
{
    const auto *bar = qstyleoption_cast<const QStyleOptionSlider *>(option);
    const QRect rect = option->rect;
    const bool horizontal = bar->orientation == Qt::Horizontal;
    const int length = horizontal ? rect.width() : rect.height();
    const int range = bar->maximum - bar->minimum;
    int handle = length;
    if (range > 0)
        handle = qBound(SCROLL_HANDLE_MINIMUM, int(qint64(length) * bar->pageStep / (range + bar->pageStep)), length);
    const int position = sliderPositionFromValue(bar->minimum, bar->maximum, bar->sliderPosition, length - handle, bar->upsideDown);
    auto span = [&](int start, int size) {
        return horizontal ? QRect(rect.left() + start, rect.top(), size, rect.height()) : QRect(rect.left(), rect.top() + start, rect.width(), size);
    };
    switch (subControl) {
    case SC_ScrollBarSlider:
        return span(position, handle);
    case SC_ScrollBarSubPage:
        return span(0, position);
    case SC_ScrollBarAddPage:
        return span(position + handle, length - position - handle);
    case SC_ScrollBarGroove:
        return rect;
    default:
        // No arrow buttons.
        return QRect();
    }
}

QRect FlatStyle::subControlRect(ComplexControl control, const QStyleOptionComplex *option, SubControl subControl, const QWidget *widget) const
{
    if (control == CC_ScrollBar && qstyleoption_cast<const QStyleOptionSlider *>(option) != nullptr)
        return visualRect(option->direction, option->rect, scrollBarRect(option, subControl));
    return QProxyStyle::subControlRect(control, option, subControl, widget);
}

void FlatStyle::drawScrollBar(const QStyleOptionComplex *option, QPainter *painter, const QWidget *widget) const
{
    const QRect handle = proxy()->subControlRect(CC_ScrollBar, option, SC_ScrollBarSlider, widget);
    if (!handle.isValid() || !isEnabled(option))
        return;
    const bool hovered = (option->activeSubControls & SC_ScrollBarSlider) && (option->state & State_MouseOver);
    const bool pressed = (option->activeSubControls & SC_ScrollBarSlider) && (option->state & State_Sunken);
    const QRectF rect = QRectF(handle).adjusted(2, 2, -2, -2);
    const qreal level = pressed ? SCROLL_HANDLE_PRESSED : (hovered ? SCROLL_HANDLE_HOVER : SCROLL_HANDLE);
    fillRounded(painter, rect, qMin(rect.width(), rect.height()) / 2, layer(ink(option, QPalette::WindowText), level));
}

void FlatStyle::drawSlider(const QStyleOptionComplex *option, QPainter *painter, const QWidget *widget) const
{
    const auto *slider = qstyleoption_cast<const QStyleOptionSlider *>(option);
    const QRect groove = proxy()->subControlRect(CC_Slider, option, SC_SliderGroove, widget);
    const QRect handle = proxy()->subControlRect(CC_Slider, option, SC_SliderHandle, widget);
    const bool horizontal = slider->orientation == Qt::Horizontal;
    constexpr qreal track = 4;
    QRectF trackRect = horizontal ? QRectF(groove.left(), groove.center().y() - track / 2 + 0.5, groove.width(), track)
                                  : QRectF(groove.center().x() - track / 2 + 0.5, groove.top(), track, groove.height());
    fillRounded(painter, trackRect, track / 2, layer(ink(option, QPalette::WindowText), 0.2 * strength(option)));
    QRectF filled = trackRect;
    const bool fromEnd = slider->upsideDown != (!horizontal);
    if (horizontal) {
        if (fromEnd)
            filled.setLeft(handle.center().x());
        else
            filled.setRight(handle.center().x());
    } else if (fromEnd) {
        filled.setTop(handle.center().y());
    } else {
        filled.setBottom(handle.center().y());
    }
    QColor accent = option->palette.color(QPalette::Active, QPalette::Highlight);
    accent.setAlphaF(strength(option));
    fillRounded(painter, filled, track / 2, accent);

    const qreal size = qMin(handle.width(), handle.height()) - 2;
    const QRectF knob(QPointF(handle.center()) - QPointF(size / 2 - 0.5, size / 2 - 0.5), QSizeF(size, size));
    painter->save();
    painter->setRenderHint(QPainter::Antialiasing);
    painter->setOpacity(painter->opacity() * strength(option));
    painter->setPen(QPen(QColor(0, 0, 0, (option->state & State_MouseOver) ? 70 : 45), 1));
    painter->setBrush(QColor(0xfa, 0xfa, 0xfb));
    painter->drawEllipse(knob.adjusted(0.5, 0.5, -0.5, -0.5));
    painter->restore();
    drawFocusRing(option, painter, knob.toAlignedRect(), size / 2);
}

void FlatStyle::drawComboBox(const QStyleOptionComplex *option, QPainter *painter, const QWidget *widget) const
{
    const auto *combo = qstyleoption_cast<const QStyleOptionComboBox *>(option);
    if (combo->frame) {
        if (combo->editable)
            drawFieldPanel(option, painter, option->rect);
        else
            drawButtonPanel(option, painter, false, false);
    }
    QStyleOption arrow = *option;
    arrow.rect = proxy()->subControlRect(CC_ComboBox, option, SC_ComboBoxArrow, widget);
    arrow.state &= ~(State_Sunken | State_On);
    proxy()->drawPrimitive(PE_IndicatorArrowDown, &arrow, painter, widget);
}

void FlatStyle::drawSpinBox(const QStyleOptionComplex *option, QPainter *painter, const QWidget *widget) const
{
    const auto *spin = qstyleoption_cast<const QStyleOptionSpinBox *>(option);
    if (spin->frame)
        drawFieldPanel(option, painter, option->rect);
    if (spin->buttonSymbols == QAbstractSpinBox::NoButtons)
        return;
    const bool plusMinus = spin->buttonSymbols == QAbstractSpinBox::PlusMinus;
    const struct {
        SubControl control;
        QAbstractSpinBox::StepEnabledFlag enabled;
        PrimitiveElement arrow;
        PrimitiveElement sign;
    } buttons[] = {
        {SC_SpinBoxUp, QAbstractSpinBox::StepUpEnabled, PE_IndicatorArrowUp, PE_IndicatorSpinPlus},
        {SC_SpinBoxDown, QAbstractSpinBox::StepDownEnabled, PE_IndicatorArrowDown, PE_IndicatorSpinMinus},
    };
    for (const auto &button : buttons) {
        QStyleOption part = *option;
        part.rect = proxy()->subControlRect(CC_SpinBox, option, button.control, widget);
        const bool enabled = isEnabled(option) && (spin->stepEnabled & button.enabled);
        if (!enabled) {
            part.state &= ~State_Enabled;
            part.palette.setCurrentColorGroup(QPalette::Disabled);
        }
        if (enabled && (option->activeSubControls & button.control)) {
            const qreal level = (option->state & State_Sunken) ? FLAT_PRESSED : ((option->state & State_MouseOver) ? FLAT_HOVER : 0);
            if (level > 0)
                fillRounded(painter, QRectF(part.rect).adjusted(1, 1, -1, -1), m_scheme.radius / 2.0, layer(ink(option, QPalette::Text), level));
        }
        part.state &= ~(State_Sunken | State_On | State_MouseOver);
        proxy()->drawPrimitive(plusMinus ? button.sign : button.arrow, &part, painter, widget);
    }
}

void FlatStyle::drawComplexControl(ComplexControl control, const QStyleOptionComplex *option, QPainter *painter, const QWidget *widget) const
{
    switch (control) {
    case CC_ScrollBar:
        if (qstyleoption_cast<const QStyleOptionSlider *>(option) != nullptr) {
            drawScrollBar(option, painter, widget);
            return;
        }
        break;
    case CC_Slider:
        if (qstyleoption_cast<const QStyleOptionSlider *>(option) != nullptr) {
            drawSlider(option, painter, widget);
            return;
        }
        break;
    case CC_ComboBox:
        if (qstyleoption_cast<const QStyleOptionComboBox *>(option) != nullptr) {
            drawComboBox(option, painter, widget);
            return;
        }
        break;
    case CC_SpinBox:
        if (qstyleoption_cast<const QStyleOptionSpinBox *>(option) != nullptr) {
            drawSpinBox(option, painter, widget);
            return;
        }
        break;
    default:
        break;
    }
    QProxyStyle::drawComplexControl(control, option, painter, widget);
}

int FlatStyle::pixelMetric(PixelMetric metric, const QStyleOption *option, const QWidget *widget) const
{
    switch (metric) {
    case PM_ScrollBarExtent:
        return SCROLL_BAR_WIDTH;
    case PM_ScrollBarSliderMin:
        return SCROLL_HANDLE_MINIMUM;
    case PM_IndicatorWidth:
    case PM_IndicatorHeight:
    case PM_ExclusiveIndicatorWidth:
    case PM_ExclusiveIndicatorHeight:
        return INDICATOR_SIZE;
    case PM_ButtonShiftHorizontal:
    case PM_ButtonShiftVertical:
    case PM_TabBarTabShiftHorizontal:
    case PM_TabBarTabShiftVertical:
    case PM_MenuPanelWidth:
        return 0;
    case PM_MenuHMargin:
    case PM_MenuVMargin:
        return 4;
    default:
        return QProxyStyle::pixelMetric(metric, option, widget);
    }
}

int FlatStyle::styleHint(StyleHint hint, const QStyleOption *option, const QWidget *widget, QStyleHintReturn *returnData) const
{
    switch (hint) {
    case SH_DialogButtonBox_ButtonsHaveIcons:
    // Shortcuts are not underlined, as in GNOME's apps.
    case SH_UnderlineShortcut:
    case SH_EtchDisabledText:
    case SH_DitherDisabledText:
    case SH_ScrollBar_ContextMenu:
        return 0;
    case SH_Menu_Scrollable:
    case SH_ComboBox_Popup:
    // Menu bars and menus follow the mouse, so the item under it is highlighted.
    case SH_MenuBar_MouseTracking:
    case SH_Menu_MouseTracking:
        return 1;
    default:
        return QProxyStyle::styleHint(hint, option, widget, returnData);
    }
}
