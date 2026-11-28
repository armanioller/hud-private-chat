// Instale no prim raiz. O prim "Fundo HUD" recebe a cor da barra.
integer BAR_FACE = 4;
float MIN_WIDTH = 0.28;
float MAX_WIDTH = 0.75;
float RESIZE_STEP = 0.07;
float BAR_DRAG_OPACITY = 0.58;
float ANIMATION_SECONDS = 0.32;
string DRAG_KEY = "chatHud.dragAppearance";
string BACKDROP_KEY = "chatHud.dragBackdrop";
string PANEL_KEY = "chatHud.openPanelLayout";
string OLD_PANEL_KEY = "chatHud.expandedPanelPosition";

integer panel;
integer backdrop;
integer pressedControl;
integer dragging;
integer animating;
integer minimized;
vector barSize;
vector panelSize;
vector panelPosition;
vector dragAnchor;
vector dragOrigin;
float lastTouch;
float animationStart;
float screenWidth = 1.0;

float clamp(float value, float lower, float upper)
{
    if (lower > upper) return (lower + upper) * 0.5;
    if (value < lower) return lower;
    if (value > upper) return upper;
    return value;
}

float smaller(float a, float b)
{
    if (a < b) return a;
    return b;
}

float larger(float a, float b)
{
    if (a > b) return a;
    return b;
}

findParts()
{
    panel = 0;
    backdrop = 0;
    integer link;
    integer count = llGetNumberOfPrims();
    for (link = 2; link <= count; ++link)
    {
        if (llGetLinkName(link) == "Fundo HUD") backdrop = link;
        else if (!panel) panel = link;
    }
}

integer savePanel()
{
    return llLinksetDataWrite(PANEL_KEY, llList2CSV([panelSize, panelPosition]));
}

readPanel()
{
    if (!panel) return;
    list layout = llGetLinkPrimitiveParams(panel, [PRIM_SIZE, PRIM_POS_LOCAL]);
    panelSize = llList2Vector(layout, 0);
    panelPosition = llList2Vector(layout, 1);
    string saved = llLinksetDataRead(PANEL_KEY);
    if (saved != "")
    {
        layout = llCSV2List(saved);
        panelSize = (vector)llList2String(layout, 0);
        panelPosition = (vector)llList2String(layout, 1);
    }
    else
    {
        saved = llLinksetDataRead(OLD_PANEL_KEY);
        if (saved != "") panelPosition = (vector)saved;
    }
}

restorePanel()
{
    if (!panel) return;
    llSetLinkPrimitiveParamsFast(panel, [PRIM_SIZE, panelSize, PRIM_POS_LOCAL, panelPosition]);
    llLinksetDataDelete(PANEL_KEY);
    llLinksetDataDelete(OLD_PANEL_KEY);
}

placeBackdrop()
{
    if (backdrop)
        llSetLinkPrimitiveParamsFast(backdrop, [
            PRIM_SIZE, <0.01, barSize.y, barSize.z>,
            PRIM_POS_LOCAL, <barSize.x * 0.5 + 0.009, 0.0, 0.0>
        ]);
}

restoreBar()
{
    dragging = FALSE;
    string saved = llLinksetDataRead(DRAG_KEY);
    if (saved != "")
    {
        list appearance = llCSV2List(saved);
        barSize = (vector)llList2String(appearance, 0);
        list rules = [PRIM_SIZE, barSize];
        integer i;
        for (i = 1; i + 2 < llGetListLength(appearance); i += 3)
        {
            rules += [PRIM_COLOR, (integer)llList2String(appearance, i),
                (vector)llList2String(appearance, i + 1), (float)llList2String(appearance, i + 2)];
        }
        llSetLinkPrimitiveParamsFast(LINK_THIS, rules);
        llLinksetDataDelete(DRAG_KEY);
    }
    saved = llLinksetDataRead(BACKDROP_KEY);
    if (backdrop && saved != "")
    {
        list appearance = llCSV2List(saved);
        llSetLinkPrimitiveParamsFast(backdrop, [PRIM_COLOR, BAR_FACE,
            (vector)llList2String(appearance, 0), (float)llList2String(appearance, 1)]);
        llLinksetDataDelete(BACKDROP_KEY);
    }
}

integer horizontalSide(integer point)
{
    if (point == ATTACH_HUD_TOP_LEFT || point == ATTACH_HUD_BOTTOM_LEFT) return 1;
    if (point == ATTACH_HUD_TOP_RIGHT || point == ATTACH_HUD_BOTTOM_RIGHT) return -1;
    return 0;
}

float verticalAnchor(integer point)
{
    if (point == ATTACH_HUD_TOP_LEFT || point == ATTACH_HUD_TOP_RIGHT || point == ATTACH_HUD_TOP_CENTER)
        return 0.5;
    if (point == ATTACH_HUD_BOTTOM_LEFT || point == ATTACH_HUD_BOTTOM_RIGHT || point == ATTACH_HUD_BOTTOM)
        return -0.5;
    return 0.0;
}

measureWidth(integer point, vector st)
{
    if (!horizontalSide(point) || llDetectedTouchFace(0) != BAR_FACE || st.x < 0.0 || st.x > 1.0) return;
    vector hit = llDetectedTouchPos(0);
    vector origin = llGetLocalPos();
    // A coordenada Y da âncora é a metade da largura, com sinal.
    float width = 2.0 * llFabs(hit.y - origin.y + (st.x - 0.5) * barSize.y);
    if (width >= 0.35 && width <= 8.0) screenWidth = width;
}

vector boundedPosition(vector destination, integer includePanel)
{
    integer point = llGetAttached();
    float half = screenWidth * 0.5;
    float anchorY = (float)horizontalSide(point) * half;
    float anchorZ = verticalAnchor(point);
    float left = -barSize.y * 0.5;
    float right = barSize.y * 0.5;
    float bottom = -barSize.z * 0.5;
    float top = barSize.z * 0.5;
    if (includePanel && panel)
    {
        left = smaller(left, panelPosition.y - panelSize.y * 0.5);
        right = larger(right, panelPosition.y + panelSize.y * 0.5);
        bottom = smaller(bottom, panelPosition.z - panelSize.z * 0.5);
        top = larger(top, panelPosition.z + panelSize.z * 0.5);
    }
    destination.y = clamp(destination.y, -half + 0.018 - left - anchorY, half - 0.018 - right - anchorY);
    destination.z = clamp(destination.z, -0.44 - bottom - anchorZ, 0.44 - top - anchorZ);
    return destination;
}

moveRoot(vector destination, integer includePanel)
{
    destination = boundedPosition(destination, includePanel);
    if (llVecDist(destination, llGetLocalPos()) >= 0.001)
        llSetLinkPrimitiveParamsFast(LINK_THIS, [PRIM_POS_LOCAL, destination]);
}

drawPanel(float amount)
{
    float height = larger(0.01, panelSize.z * amount);
    float width = 0.01 + (panelSize.y - 0.01) * amount;
    float top = panelPosition.z + panelSize.z * 0.5;
    float tuckedX = larger(panelPosition.x, barSize.x * 0.5 + 0.025 + panelSize.x * 0.5);
    // The collapsed panel fits directly behind the bar, including its backdrop.
    float x = tuckedX + (panelPosition.x - tuckedX) * amount;
    float z = 0.005 + (top - 0.005) * amount - height * 0.5;
    llSetLinkPrimitiveParamsFast(panel, [
        PRIM_SIZE, <panelSize.x, width, height>,
        PRIM_POS_LOCAL, <x, panelPosition.y * amount, z>
    ]);
}

resizeHud(integer direction)
{
    if (!panel) return;
    float panelWidthExtent = larger(barSize.y, panelSize.y + 2.0 * llFabs(panelPosition.y));
    float panelHeightExtent = larger(barSize.z * 0.5, panelPosition.z + panelSize.z * 0.5)
        - smaller(-barSize.z * 0.5, panelPosition.z - panelSize.z * 0.5);
    float largest = smaller(MAX_WIDTH, barSize.y * (screenWidth - 0.036) / panelWidthExtent);
    largest = smaller(largest, barSize.y * 0.88 / panelHeightExtent);
    float smallest = smaller(MIN_WIDTH, largest);
    float width = clamp(barSize.y + (float)direction * RESIZE_STEP, smallest, largest);
    if (llFabs(width - barSize.y) < 0.001) return;

    float factor = width / barSize.y;
    vector nextBar = <barSize.x, width, larger(0.012, barSize.z * factor)>;
    vector nextSize = <panelSize.x, panelSize.y * factor, panelSize.z * factor>;
    vector nextPosition = <panelPosition.x, panelPosition.y * factor, panelPosition.z * factor>;
    if (minimized && llLinksetDataWrite(PANEL_KEY, llList2CSV([nextSize, nextPosition])) != 0) return;
    barSize = nextBar;
    panelSize = nextSize;
    panelPosition = nextPosition;
    llSetLinkPrimitiveParamsFast(LINK_THIS, [PRIM_SIZE, barSize]);
    placeBackdrop();
    if (minimized) drawPanel(0.0);
    else restorePanel();
    moveRoot(llGetLocalPos(), !minimized);
}

togglePanel()
{
    if (!panel || savePanel() != 0) return;
    if (minimized)
    {
        resizeHud(0);
        moveRoot(llGetLocalPos(), TRUE);
        drawPanel(0.0);
    }
    animationStart = llGetTime();
    animating = TRUE;
    llSetTimerEvent(0.06);
}

integer controlAt(vector st)
{
    if (llDetectedLinkNumber(0) != LINK_ROOT || llDetectedTouchFace(0) != BAR_FACE || st.x > 1.0) return 0;
    if (st.x >= 0.91) return 3;
    if (st.x >= 0.825) return 2;
    if (st.x >= 0.74) return 1;
    return 0;
}

initialize()
{
    if (llGetLinkNumber() > LINK_ROOT) return;
    llSetTimerEvent(0.0);
    animating = FALSE;
    pressedControl = 0;
    minimized = FALSE;
    findParts();
    barSize = llGetScale();
    restoreBar();
    placeBackdrop();
    readPanel();
    if (llLinksetDataRead(PANEL_KEY) != "" || llLinksetDataRead(OLD_PANEL_KEY) != "") restorePanel();
}

startDrag()
{
    list appearance = [barSize];
    list rules = [PRIM_SIZE, <barSize.x, 6.0, 6.0>];
    float trackingOpacity = 0.028;
    if (backdrop) trackingOpacity = 0.0;
    integer sides = llGetNumberOfSides();
    integer face;
    for (face = 0; face < sides; ++face)
    {
        vector color = llGetColor(face);
        appearance += [face, color, llGetAlpha(face)];
        rules += [PRIM_COLOR, face, color, trackingOpacity];
    }
    if (llLinksetDataWrite(DRAG_KEY, llList2CSV(appearance)) != 0) return;
    if (backdrop)
    {
        list color = llGetLinkPrimitiveParams(backdrop, [PRIM_COLOR, BAR_FACE]);
        if (llLinksetDataWrite(BACKDROP_KEY, llList2CSV(color)) != 0)
        {
            llLinksetDataDelete(DRAG_KEY);
            return;
        }
        llSetLinkPrimitiveParamsFast(backdrop, [PRIM_COLOR, BAR_FACE, llList2Vector(color, 0),
            llList2Float(color, 1) * BAR_DRAG_OPACITY]);
    }
    dragAnchor = llDetectedTouchPos(0);
    dragOrigin = llGetLocalPos();
    lastTouch = llGetTime();
    dragging = TRUE;
    llSetTimerEvent(0.5);
    llSetLinkPrimitiveParamsFast(LINK_THIS, rules);
}

moveHud()
{
    if (llDetectedTouchFace(0) == TOUCH_INVALID_FACE) return;
    vector delta = llDetectedTouchPos(0) - dragAnchor;
    moveRoot(dragOrigin + <0.0, delta.y, delta.z>, !minimized);
}

default
{
    state_entry() { initialize(); }
    attach(key wearer) { initialize(); }
    on_rez(integer parameter) { initialize(); }
    changed(integer flags)
    {
        if (flags & CHANGED_LINK) initialize();
    }

    touch_start(integer count)
    {
        integer point = llGetAttached();
        if (point < ATTACH_HUD_CENTER_2 || point > ATTACH_HUD_BOTTOM_RIGHT) return;
        if (llDetectedKey(0) != llGetOwner() || dragging || animating) return;
        if (llGetLinkNumber() != LINK_ROOT || llDetectedLinkNumber(0) != LINK_ROOT) return;
        if (llDetectedTouchFace(0) == TOUCH_INVALID_FACE) return;
        barSize = llGetScale();
        readPanel();
        vector st = llDetectedTouchST(0);
        measureWidth(point, st);
        pressedControl = controlAt(st);
        if (!pressedControl)
        {
            resizeHud(0);
            startDrag();
        }
    }

    touch(integer count)
    {
        if (!dragging || llDetectedKey(0) != llGetOwner()) return;
        lastTouch = llGetTime();
        moveHud();
    }

    touch_end(integer count)
    {
        if (llDetectedKey(0) != llGetOwner()) return;
        if (pressedControl)
        {
            integer action = pressedControl;
            pressedControl = 0;
            if (action != controlAt(llDetectedTouchST(0))) return;
            if (action == 3) togglePanel();
            else if (action == 2) resizeHud(1);
            else resizeHud(-1);
            return;
        }
        if (!dragging) return;
        moveHud();
        restoreBar();
        llSetTimerEvent(0.0);
    }

    timer()
    {
        if (animating)
        {
            float progress = clamp((llGetTime() - animationStart) / ANIMATION_SECONDS, 0.0, 1.0);
            if (progress >= 1.0)
            {
                animating = FALSE;
                llSetTimerEvent(0.0);
                minimized = !minimized;
                if (minimized) drawPanel(0.0);
                else restorePanel();
                return;
            }
            progress = progress * progress * (3.0 - 2.0 * progress);
            if (!minimized) progress = 1.0 - progress;
            drawPanel(progress);
            return;
        }
        if (llGetTime() - lastTouch >= 2.0)
        {
            restoreBar();
            llSetTimerEvent(0.0);
        }
    }
}
