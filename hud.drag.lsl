// Instale na barrinha. O painel ou a barrinha podem ser o prim raiz.
integer BAR_FACE = 4;
key BAR_TEXTURE = "158ee067-5883-1322-2f87-590e1a24ad46";
vector BACKDROP_COLOR = <0.761, 0.875, 0.600>; // Verde-sálvia #C2DF99.
integer PRIM_CLICK_ACTION_RULE = 43;
integer CLICK_THROUGH = 9;
integer PARTS_WAITING = 2;
float BAR_THICKNESS = 0.016;
float BAR_ASPECT = 0.0625;
float PANEL_THICKNESS = 0.012;
float MIN_WIDTH = 0.32;
float MAX_WIDTH = 0.75;
float RESIZE_STEP = 0.07;
float SIDE_MARGIN = 0.006;
float VERTICAL_MARGIN = 0.028;
float BAR_DRAG_OPACITY = 0.58;
float FRAME_INTERVAL = 0.05;
float RESIZE_SECONDS = 0.38;
float DRAG_SETTLE_SECONDS = 0.20;
float ARTWORK_QUIET_SECONDS = 0.12;
float DRAG_CAPTURE_SPAN = 32.0;
float SIDE_SWITCH_MARGIN = 0.018;
float UNREAD_PULSE_INTERVAL = 0.45;
float UNREAD_PULSE_SECONDS = 3.6;
integer DATA_NOUPDATE = 5;
string DRAG_KEY = "chatHud.dragAppearance";
string BACKDROP_KEY = "chatHud.dragBackdrop";
string BAR_COLOR_KEY = "chatHud.barColor";
string UNREAD_KEY = "chatHud.unread";
integer UNREAD_PANEL_OPEN_MESSAGE = 0x485544;
string PANEL_KEY = "chatHud.openPanelLayout";
string PANEL_FACE_KEY = "chatHud.hiddenPanelFace";
string OLD_PANEL_KEY = "chatHud.expandedPanelPosition";

integer bar;
integer panel;
integer backdrop;
integer pressedControl;
integer dragging;
integer settlingDrag;
integer animating;
integer minimized;
integer showingPanel;
integer ready;
integer waitingForPanel;
integer cameraGranted;
integer widthMeasured;
integer barColorPending;
integer panelAbove;
integer unreadCount;
integer unreadHighlight;
vector barSize;
vector panelSize;
vector displayedPanelOffset;
vector frameAnchor;
vector animationFromAnchor;
vector animationToAnchor;
vector dragAnchor;
vector dragOrigin;
vector lastSettledPosition;
float animationFromWidth;
float animationToWidth;
float settleUntil;
float sizeRetryAfter;
float showAfter;
float lastTouch;
float animationStart;
float panelDeadline;
float displayedPanelWidth;
float unreadPulseUntil;
float unreadNextPulse;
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

vector configuredBarColor()
{
    string hex = llToLower(llLinksetDataRead(BAR_COLOR_KEY));
    if (llStringLength(hex) != 7 || llGetSubString(hex, 0, 0) != "#") return BACKDROP_COLOR;
    integer index;
    for (index = 1; index < 7; ++index)
        if (llSubStringIndex("0123456789abcdef", llGetSubString(hex, index, index)) == -1) return BACKDROP_COLOR;
    integer rgb = (integer)("0x" + llGetSubString(hex, 1, -1));
    vector color = <((rgb >> 16) & 255), ((rgb >> 8) & 255), (rgb & 255)>;
    return color / 255.0;
}

applyBarColor()
{
    if (dragging || settlingDrag)
    {
        barColorPending = TRUE;
        return;
    }
    barColorPending = FALSE;
    if (!ready) return;
    vector color = configuredBarColor();
    if (!backdrop) color = <1.0, 1.0, 1.0>;
    if (unreadHighlight)
    {
        vector amber = <1.0, 0.68, 0.18>;
        if (llVecDist(color, amber) < 0.28) color = <0.28, 0.73, 1.0>;
        else color = amber;
    }
    if (backdrop) llSetLinkColor(backdrop, color, BAR_FACE);
    else llSetLinkColor(bar, color, BAR_FACE);
}

idleTimer()
{
    if (unreadPulseUntil) llSetTimerEvent(UNREAD_PULSE_INTERVAL);
    else llSetTimerEvent(0.0);
}

readUnread()
{
    integer next = (integer)llLinksetDataRead(UNREAD_KEY);
    if (next == unreadCount) return;
    if (next > 0 && !unreadCount)
    {
        float now = llGetTime();
        unreadHighlight = TRUE;
        unreadPulseUntil = now + UNREAD_PULSE_SECONDS;
        unreadNextPulse = now + UNREAD_PULSE_INTERVAL;
    }
    else if (next <= 0)
    {
        unreadHighlight = FALSE;
        unreadPulseUntil = 0.0;
    }
    unreadCount = next;
    applyBarColor();
    if (!waitingForPanel && !dragging && !settlingDrag && !showingPanel && !animating) idleTimer();
}

updateUnreadPulse(float now)
{
    if (unreadPulseUntil <= 0.0) return;
    if (now >= unreadPulseUntil)
    {
        unreadPulseUntil = 0.0;
        unreadHighlight = (unreadCount > 0);
    }
    else if (now >= unreadNextPulse)
    {
        unreadHighlight = !unreadHighlight;
        unreadNextPulse = now + UNREAD_PULSE_INTERVAL;
    }
    else return;
    applyBarColor();
}

integer findParts()
{
    panel = 0;
    backdrop = 0;
    integer count = llGetNumberOfPrims();
    if (count < 2 || count > 3)
    {
        llOwnerSay("HUD: ligue a barrinha ao painel e, se usar, a um cubo de fundo.");
        return FALSE;
    }
    if (llGetListLength(llGetLinkMedia(bar, BAR_FACE, [PRIM_MEDIA_HOME_URL])))
    {
        llOwnerSay("HUD: hud.drag.lsl está no mesmo prim que tem mídia. Transfira este script para a barrinha.");
        return FALSE;
    }
    integer first;
    integer second;
    integer link;
    for (link = LINK_ROOT; link <= count; ++link)
    {
        if (link != bar)
        {
            if (first) second = link;
            else first = link;
        }
    }
    if (count == 2)
    {
        panel = first;
        return TRUE;
    }

    integer firstHasMedia = llGetListLength(llGetLinkMedia(first, BAR_FACE, [PRIM_MEDIA_HOME_URL]));
    integer secondHasMedia = llGetListLength(llGetLinkMedia(second, BAR_FACE, [PRIM_MEDIA_HOME_URL]));
    if (firstHasMedia && secondHasMedia)
    {
        llOwnerSay("HUD: dois prims têm mídia na face 4. Deixe a mídia no painel do chat.");
        return FALSE;
    }
    if (firstHasMedia || secondHasMedia)
    {
        if (firstHasMedia) panel = first;
        else panel = second;
    }
    else
    {
        integer firstNamed = llGetLinkName(first) == "Fundo HUD";
        integer secondNamed = llGetLinkName(second) == "Fundo HUD";
        if (firstNamed == secondNamed) return PARTS_WAITING;
        if (firstNamed) panel = second;
        else panel = first;
    }
    if (panel == first) backdrop = second;
    else backdrop = first;
    if (bar != LINK_ROOT && panel != LINK_ROOT)
    {
        llOwnerSay("HUD: deixe o painel ou a barrinha como prim raiz. O cubo de fundo fica como filho.");
        return FALSE;
    }
    return TRUE;
}

integer isHudPoint(integer point)
{
    return point >= ATTACH_HUD_CENTER_2 && point <= ATTACH_HUD_BOTTOM_RIGHT;
}

vector attachmentPosition()
{
    if (bar == LINK_ROOT) return llGetLocalPos();
    return llList2Vector(llGetLinkPrimitiveParams(LINK_ROOT, [PRIM_POS_LOCAL]), 0);
}

vector currentBarPosition()
{
    vector position = attachmentPosition();
    if (panel == LINK_ROOT) position -= displayedPanelOffset;
    return position;
}

vector backdropOffset()
{
    return <barSize.x * 0.5 + 0.009, 0.0, 0.0>;
}

readPanel()
{
    if (!panel) return;
    panelSize = llList2Vector(llGetLinkPrimitiveParams(panel, [PRIM_SIZE]), 0);
    string saved = llLinksetDataRead(PANEL_KEY);
    if (saved != "")
        panelSize = (vector)llList2String(llCSV2List(saved), 0);
}

integer rememberPanelFace()
{
    string saved = llLinksetDataRead(PANEL_FACE_KEY);
    if (saved == "")
    {
        list face = llGetLinkPrimitiveParams(panel, [PRIM_COLOR, BAR_FACE]);
        if (llGetListLength(face) != 2) return FALSE;
        saved = llList2CSV(face);
        if (llLinksetDataWrite(PANEL_FACE_KEY, saved) != 0) return FALSE;
    }
    return TRUE;
}

restorePanelFace()
{
    string saved = llLinksetDataRead(PANEL_FACE_KEY);
    if (saved == "") return;
    list face = llCSV2List(saved);
    llSetLinkPrimitiveParamsFast(panel, [PRIM_COLOR, BAR_FACE,
        (vector)llList2String(face, 0), (float)llList2String(face, 1)]);
    llLinksetDataDelete(PANEL_FACE_KEY);
}

showPanelWhenReady()
{
    showingPanel = TRUE;
    showAfter = llGetTime() + DRAG_SETTLE_SECONDS;
    llSetTimerEvent(FRAME_INTERVAL);
}

restoreBackdrop()
{
    string saved = llLinksetDataRead(BACKDROP_KEY);
    if (backdrop && saved != "")
    {
        list appearance = llCSV2List(saved);
        llSetLinkPrimitiveParamsFast(backdrop, [PRIM_COLOR, BAR_FACE,
            (vector)llList2String(appearance, 0), (float)llList2String(appearance, 1)]);
        llLinksetDataDelete(BACKDROP_KEY);
    }
}

list barTextureRules(key texture)
{
    return [PRIM_TEXTURE, BAR_FACE, texture, <1.0, 1.0, 0.0>, ZERO_VECTOR, 0.0];
}

restoreBar(integer restoreSize)
{
    dragging = FALSE;
    settlingDrag = FALSE;
    string saved = llLinksetDataRead(DRAG_KEY);
    if (saved != "")
    {
        list appearance = llCSV2List(saved);
        barSize = (vector)llList2String(appearance, 0);
        list rules = [];
        if (restoreSize) rules = [PRIM_SIZE, barSize];
        integer i;
        for (i = 1; i + 2 < llGetListLength(appearance); i += 3)
        {
            rules += [PRIM_COLOR, (integer)llList2String(appearance, i),
                (vector)llList2String(appearance, i + 1), (float)llList2String(appearance, i + 2)];
        }
        rules += barTextureRules(BAR_TEXTURE);
        llSetLinkPrimitiveParamsFast(LINK_THIS, rules);
        llLinksetDataDelete(DRAG_KEY);
    }
    restoreBackdrop();
    if (barColorPending) applyBarColor();
}

finishDrag()
{
    dragging = FALSE;
    settlingDrag = TRUE;
    restoreBackdrop();
    // This synchronous size change leaves the artwork off the hit surface.
    llSetLinkPrimitiveParams(LINK_THIS, [PRIM_SIZE, barSize]);
    lastSettledPosition = currentBarPosition();
    settleUntil = llGetTime() + ARTWORK_QUIET_SECONDS;
    sizeRetryAfter = llGetTime() + 0.5;
    llSetTimerEvent(FRAME_INTERVAL);
}

showArtworkWhenStable()
{
    float now = llGetTime();
    if (llVecDist(llGetScale(), barSize) > 0.001)
    {
        if (now >= sizeRetryAfter)
        {
            llSetLinkPrimitiveParams(LINK_THIS, [PRIM_SIZE, barSize]);
            sizeRetryAfter = llGetTime() + 0.5;
        }
        settleUntil = llGetTime() + ARTWORK_QUIET_SECONDS;
        return;
    }

    vector position = currentBarPosition();
    if (llVecDist(position, lastSettledPosition) > 0.001)
    {
        lastSettledPosition = position;
        settleUntil = now + ARTWORK_QUIET_SECONDS;
        return;
    }
    if (now < settleUntil) return;

    // Restore the texture and alpha together, with no geometry changes.
    restoreBar(FALSE);
    idleTimer();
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

readViewerWidth()
{
    if (!cameraGranted) return;
    float aspect = llGetCameraAspect();
    if (aspect < 0.35 || aspect > 8.0) return;
    screenWidth = aspect;
    widthMeasured = TRUE;
}

measureWidth(integer point, vector st)
{
    readViewerWidth();
    if (!horizontalSide(point) || llDetectedTouchFace(0) != BAR_FACE || st.x < 0.0 || st.x > 1.0) return;
    vector hit = llDetectedTouchPos(0);
    vector origin = currentBarPosition();
    // A coordenada Y da âncora é a metade da largura, com sinal.
    float width = 2.0 * llFabs(hit.y - origin.y + (st.x - 0.5) * barSize.y);
    if (width >= 0.35 && width <= 8.0)
    {
        screenWidth = width;
        widthMeasured = TRUE;
    }
}

float barHeight(float width)
{
    return larger(0.018, width * BAR_ASPECT);
}

vector boundedPosition(vector destination, float width)
{
    integer point = llGetAttached();
    float half = screenWidth * 0.5;
    float anchorY = (float)horizontalSide(point) * half;
    float anchorZ = verticalAnchor(point);
    float side = half - SIDE_MARGIN - width * 0.5;
    float vertical = 0.5 - VERTICAL_MARGIN - barHeight(width) * 0.5;
    destination.y = clamp(destination.y, -side - anchorY, side - anchorY);
    destination.z = clamp(destination.z, -vertical - anchorZ, vertical - anchorZ);
    return destination;
}

vector panelPlacement(float width, vector anchor)
{
    if (!isHudPoint(llGetAttached())) return <0.0, width, -(width + barHeight(width)) * 0.5>;
    float screenZ = anchor.z + verticalAnchor(llGetAttached());
    float clearance = 0.5 - VERTICAL_MARGIN - barHeight(width) * 0.5;
    float below = clearance + screenZ;
    float above = clearance - screenZ;
    if (below >= width) panelAbove = FALSE;
    else if (above >= width) panelAbove = TRUE;
    else if (llFabs(above - below) >= SIDE_SWITCH_MARGIN) panelAbove = (above > below);

    float available = below;
    float direction = -1.0;
    if (panelAbove)
    {
        available = above;
        direction = 1.0;
    }
    // If neither side fits at this bar position, keep the whole page in view.
    float panelWidth = smaller(width, available);
    return <0.0, panelWidth, direction * (panelWidth + barHeight(width)) * 0.5>;
}

moveRoot(vector destination)
{
    destination = boundedPosition(destination, barSize.y);
    if (llVecDist(destination, currentBarPosition()) < 0.001) return;
    vector placement = panelPlacement(barSize.y, destination);
    vector offset = <0.0, 0.0, placement.z>;
    integer offsetChanged = llVecDist(offset, displayedPanelOffset) >= 0.001;
    if (!offsetChanged) offset = displayedPanelOffset;
    vector rootPosition = destination;
    if (panel == LINK_ROOT) rootPosition += offset;
    list rules = [PRIM_LINK_TARGET, LINK_ROOT, PRIM_POS_LOCAL, rootPosition];
    if (offsetChanged)
    {
        vector barOffset = ZERO_VECTOR;
        if (panel == LINK_ROOT)
        {
            barOffset = -offset;
            rules += [PRIM_LINK_TARGET, bar, PRIM_POS_LOCAL, barOffset];
        }
        else rules += [PRIM_LINK_TARGET, panel, PRIM_POS_LOCAL, offset];
        if (backdrop && panel == LINK_ROOT)
            rules += [PRIM_LINK_TARGET, backdrop, PRIM_POS_LOCAL, barOffset + backdropOffset()];
        displayedPanelOffset = offset;
    }
    if (!minimized && llFabs(placement.y - displayedPanelWidth) >= 0.001)
    {
        displayedPanelWidth = placement.y;
        rules += [PRIM_LINK_TARGET, panel, PRIM_SIZE, <PANEL_THICKNESS, placement.y, placement.y>];
    }
    llSetLinkPrimitiveParamsFast(LINK_ROOT, rules);
}

integer rememberPanel(float width)
{
    vector size = <PANEL_THICKNESS, width, width>;
    integer result = llLinksetDataWrite(PANEL_KEY, llList2CSV([size]));
    return result == 0 || result == DATA_NOUPDATE;
}

drawFrame(float width, vector anchor)
{
    barSize = <BAR_THICKNESS, width, barHeight(width)>;
    frameAnchor = boundedPosition(anchor, width);
    vector placement = panelPlacement(width, frameAnchor);
    vector size = <PANEL_THICKNESS, placement.y, placement.y>;
    if (minimized) size = <PANEL_THICKNESS, 0.01, 0.01>;
    // Keep the bar at the same anchor when the panel changes visibility.
    vector offset = <0.0, 0.0, placement.z>;
    vector barOffset;
    vector rootPosition = frameAnchor;
    vector panelLocalPosition = offset;
    if (panel == LINK_ROOT)
    {
        barOffset = -offset;
        rootPosition += offset;
        panelLocalPosition = rootPosition;
    }

    integer isHud = isHudPoint(llGetAttached());
    list rules = [PRIM_LINK_TARGET, panel];
    if (minimized)
    {
        list face = llCSV2List(llLinksetDataRead(PANEL_FACE_KEY));
        rules += [PRIM_COLOR, BAR_FACE, (vector)llList2String(face, 0), 0.0];
    }
    rules += [PRIM_SIZE, size];
    if (panel != LINK_ROOT || isHud) rules += [PRIM_POS_LOCAL, panelLocalPosition];
    rules += [PRIM_LINK_TARGET, bar, PRIM_SIZE, barSize];
    if (bar != LINK_ROOT) rules += [PRIM_POS_LOCAL, barOffset];
    else if (isHud) rules += [PRIM_POS_LOCAL, rootPosition];
    if (backdrop)
        rules += [PRIM_LINK_TARGET, backdrop, PRIM_SIZE, <0.01, width, barSize.z>,
            PRIM_POS_LOCAL, barOffset + backdropOffset()];
    // One ordered update per frame, with the panel and both layers of the bar.
    llSetLinkPrimitiveParamsFast(LINK_ROOT, rules);
    displayedPanelOffset = offset;
    displayedPanelWidth = placement.y;
}

alignHud()
{
    float width = clamp(larger(panelSize.y, panelSize.z), MIN_WIDTH, MAX_WIDTH);
    list barRules = barTextureRules(BAR_TEXTURE) + [PRIM_CLICK_ACTION_RULE, CLICK_ACTION_TOUCH,
        PRIM_COLOR, BAR_FACE, <1.0, 1.0, 1.0>, 1.0,
        PRIM_ALPHA_MODE, BAR_FACE, PRIM_ALPHA_MODE_BLEND, 0];
    vector anchor = attachmentPosition();
    if (panel == LINK_ROOT)
    {
        rotation facing = llList2Rot(llGetLinkPrimitiveParams(LINK_ROOT, [PRIM_ROT_LOCAL]), 0);
        anchor += llGetLocalPos() * facing;
    }
    if (isHudPoint(llGetAttached()))
    {
        anchor.x = 0.0;
        if (bar == LINK_ROOT) barRules += [PRIM_ROT_LOCAL, ZERO_ROTATION];
        else llSetLinkPrimitiveParamsFast(LINK_ROOT, [PRIM_ROT_LOCAL, ZERO_ROTATION]);
    }
    if (bar != LINK_ROOT) barRules += [PRIM_ROT_LOCAL, ZERO_ROTATION];
    llSetLinkPrimitiveParamsFast(LINK_THIS, barRules);
    if (panel != LINK_ROOT) llSetLinkPrimitiveParamsFast(panel, [PRIM_ROT_LOCAL, ZERO_ROTATION]);
    drawFrame(width, anchor);
    rememberPanel(width);
    if (llLinksetDataRead(PANEL_FACE_KEY) != "") showPanelWhenReady();
    llLinksetDataDelete(OLD_PANEL_KEY);
    if (backdrop)
        llSetLinkPrimitiveParamsFast(backdrop, [PRIM_TEXTURE, BAR_FACE, TEXTURE_BLANK,
            <1.0, 1.0, 0.0>, ZERO_VECTOR, 0.0,
            PRIM_COLOR, BAR_FACE, configuredBarColor(), 1.0,
            PRIM_ALPHA_MODE, BAR_FACE, PRIM_ALPHA_MODE_BLEND, 0,
            PRIM_ROT_LOCAL, ZERO_ROTATION, PRIM_CLICK_ACTION_RULE, CLICK_THROUGH,
            PRIM_FULLBRIGHT, BAR_FACE, TRUE]);
    readUnread();
    applyBarColor();
}

startResize(float width)
{
    if (!rememberPanel(width)) return;
    animationFromWidth = barSize.y;
    animationFromAnchor = currentBarPosition();
    if (animating) animationFromAnchor = frameAnchor;
    animationToWidth = width;
    animationToAnchor = boundedPosition(animationFromAnchor, width);
    animationStart = llGetTime();
    animating = TRUE;
    llSetTimerEvent(FRAME_INTERVAL);
}

resizeHud(integer direction)
{
    if (!panel) return;
    float largest = smaller(MAX_WIDTH, screenWidth - SIDE_MARGIN * 2.0);
    largest = smaller(largest, 0.88 / (1.0 + BAR_ASPECT));
    float smallest = smaller(MIN_WIDTH, largest);
    float currentWidth = barSize.y;
    if (animating) currentWidth = animationToWidth;
    float width = clamp(currentWidth + (float)direction * RESIZE_STEP, smallest, largest);
    if (llFabs(width - currentWidth) >= 0.001) startResize(width);
}

togglePanel()
{
    if (!panel) return;
    float width = barSize.y;
    vector anchor = currentBarPosition();
    if (animating) anchor = frameAnchor;
    if (minimized)
    {
        animating = FALSE;
        minimized = FALSE;
        drawFrame(width, anchor);
        showPanelWhenReady();
        if (unreadCount > 0) llMessageLinked(panel, UNREAD_PANEL_OPEN_MESSAGE, "panel-open", llGetOwner());
        return;
    }
    if (!rememberPanel(width)) return;
    if (!rememberPanelFace()) return;
    animating = FALSE;
    minimized = TRUE;
    showingPanel = FALSE;
    idleTimer();
    drawFrame(width, anchor);
}

integer controlAt(vector st)
{
    integer link = llDetectedLinkNumber(0);
    if ((link != bar && link != backdrop) || llDetectedTouchFace(0) != BAR_FACE || st.x > 1.0) return 0;
    if (st.x >= 0.91) return 3;
    if (st.x >= 0.825) return 2;
    if (st.x >= 0.74) return 1;
    return 0;
}

finishSetup(integer parts)
{
    waitingForPanel = FALSE;
    llSetTimerEvent(0.0);
    ready = (parts == TRUE);
    barSize = llGetScale();
    restoreBar(TRUE);
    if (!ready) return;
    readPanel();
    alignHud();
}

initialize()
{
    ready = FALSE;
    waitingForPanel = FALSE;
    bar = llGetLinkNumber();
    if (!bar)
    {
        llOwnerSay("HUD: ligue a barrinha e o painel antes de vestir.");
        return;
    }
    llSetTimerEvent(0.0);
    animating = FALSE;
    minimized = FALSE;
    showingPanel = FALSE;
    cameraGranted = FALSE;
    widthMeasured = FALSE;
    pressedControl = 0;
    panelAbove = FALSE;
    unreadCount = 0;
    unreadHighlight = FALSE;
    unreadPulseUntil = 0.0;
    if (isHudPoint(llGetAttached())) llRequestPermissions(llGetOwner(), PERMISSION_TRACK_CAMERA);
    integer parts = findParts();
    if (parts != PARTS_WAITING)
    {
        finishSetup(parts);
        return;
    }
    if (isHudPoint(llGetAttached()))
    {
        waitingForPanel = TRUE;
        panelDeadline = llGetTime() + 75.0;
        llSetTimerEvent(1.0);
    }
}

startDrag()
{
    list appearance = [barSize];
    list rules = barTextureRules(TEXTURE_TRANSPARENT);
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
    // The invisible plane crosses Firestorm's scale interpolation threshold.
    rules += [PRIM_SIZE, <barSize.x, DRAG_CAPTURE_SPAN, DRAG_CAPTURE_SPAN>];
    if (llLinksetDataWrite(DRAG_KEY, llList2CSV(appearance)) != 0) return;
    if (backdrop)
    {
        list color = llGetLinkPrimitiveParams(backdrop, [PRIM_COLOR, BAR_FACE]);
        if (llLinksetDataWrite(BACKDROP_KEY, llList2CSV(color)) != 0)
        {
            llLinksetDataDelete(DRAG_KEY);
            return;
        }
        rules += [PRIM_LINK_TARGET, backdrop, PRIM_COLOR, BAR_FACE, llList2Vector(color, 0),
            llList2Float(color, 1) * BAR_DRAG_OPACITY];
    }
    dragAnchor = llDetectedTouchPos(0);
    dragOrigin = currentBarPosition();
    lastTouch = llGetTime();
    dragging = TRUE;
    llSetTimerEvent(0.5);
    llSetLinkPrimitiveParamsFast(LINK_THIS, rules);
}

moveHud()
{
    if (llDetectedTouchFace(0) == TOUCH_INVALID_FACE) return;
    vector hit = llDetectedTouchPos(0);
    if (!widthMeasured)
        screenWidth = larger(screenWidth, smaller(3.5, llFabs(hit.y) * 2.0));
    vector delta = hit - dragAnchor;
    moveRoot(dragOrigin + <0.0, delta.y, delta.z>);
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

    linkset_data(integer action, string name, string value)
    {
        if (name == UNREAD_KEY || action == LINKSETDATA_RESET) readUnread();
        if (name == BAR_COLOR_KEY || action == LINKSETDATA_RESET) applyBarColor();
    }

    run_time_permissions(integer permissions)
    {
        cameraGranted = (permissions & PERMISSION_TRACK_CAMERA) && llGetPermissionsKey() == llGetOwner();
        readViewerWidth();
    }

    touch_start(integer count)
    {
        integer point = llGetAttached();
        if (!ready || !isHudPoint(point)) return;
        if (llDetectedKey(0) != llGetOwner() || dragging || settlingDrag) return;
        integer link = llDetectedLinkNumber(0);
        if (link != bar && link != backdrop) return;
        if (llDetectedTouchFace(0) == TOUCH_INVALID_FACE) return;
        vector st = llDetectedTouchST(0);
        measureWidth(point, st);
        pressedControl = controlAt(st);
        if (!pressedControl && link == bar && !animating && !showingPanel) startDrag();
    }

    touch(integer count)
    {
        if (llDetectedKey(0) != llGetOwner()) return;
        if (pressedControl && llDetectedTouchFace(0) != TOUCH_INVALID_FACE)
        {
            vector st = llDetectedTouchST(0);
            if (st != TOUCH_INVALID_TEXCOORD && pressedControl != controlAt(st)) pressedControl = 0;
        }
        if (!dragging) return;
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
            vector st = llDetectedTouchST(0);
            if (llDetectedTouchFace(0) != TOUCH_INVALID_FACE && st != TOUCH_INVALID_TEXCOORD && action != controlAt(st)) return;
            if (action == 3) togglePanel();
            else if (action == 2) resizeHud(1);
            else resizeHud(-1);
            return;
        }
        if (!dragging) return;
        // Firestorm may reposition the pointer before reporting mouse-up.
        finishDrag();
    }

    timer()
    {
        if (waitingForPanel)
        {
            integer parts = findParts();
            if (parts != PARTS_WAITING) finishSetup(parts);
            else if (llGetTime() >= panelDeadline)
            {
                finishSetup(FALSE);
                llOwnerSay("HUD: ainda não achei a mídia do chat. Confira o script do painel ou dê o nome Fundo HUD só ao cubo de fundo e reinicie a barrinha.");
            }
            return;
        }
        float now = llGetTime();
        updateUnreadPulse(now);
        if (settlingDrag)
        {
            showArtworkWhenStable();
            return;
        }
        if (showingPanel && now >= showAfter)
        {
            restorePanelFace();
            showingPanel = FALSE;
        }
        if (animating)
        {
            float time = clamp((now - animationStart) / RESIZE_SECONDS, 0.0, 1.0);
            float progress = time * time * (3.0 - 2.0 * time);
            drawFrame(animationFromWidth + (animationToWidth - animationFromWidth) * progress,
                animationFromAnchor + (animationToAnchor - animationFromAnchor) * progress);
            if (time >= 1.0)
            {
                animating = FALSE;
                if (!showingPanel) idleTimer();
            }
            return;
        }
        if (dragging && now - lastTouch >= 2.0) finishDrag();
        else if (!dragging && !showingPanel && unreadPulseUntil <= 0.0) idleTimer();
    }
}

// FIM DO SCRIPT HUD.DRAG.LSL
