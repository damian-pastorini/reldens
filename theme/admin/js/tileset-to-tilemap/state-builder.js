class TilesetStateBuilder
{
    constructor(app)
    {
        this.app = app;
        this.rowBinder = new TilesetRowBinder(app);
    }

    remapImageUrl(imageUrl, sessionId)
    {
        if(!imageUrl){
            return imageUrl;
        }
        let normalized = imageUrl.startsWith('/') ? imageUrl.slice(1) : imageUrl;
        let match = normalized.match(/^tileset-image\/[^/]+\/(.+)$/);
        if(!match){
            return normalized;
        }
        return 'tileset-image/'+sessionId+'/'+match[1];
    }

    buildElementsList(elementsData, startIndex)
    {
        let elements = [];
        for(let elementData of elementsData){
            let colorIndex = startIndex + elements.length;
            let itemType = elementData.type || SharedUtils.ELEMENT_TYPE;
            let approved = 'undefined' !== typeof elementData.approved
                ? elementData.approved
                : SharedUtils.CLUSTER_TYPE !== itemType && SharedUtils.SPOT_TYPE !== itemType;
            let item = SharedUtils.makeElement(
                elementData.name, colorIndex, elementData.layers, approved, itemType
            );
            item.quantity = elementData.quantity || 1;
            item.freeSpaceAround = 'undefined' !== typeof elementData.freeSpaceAround
                ? elementData.freeSpaceAround
                : 1;
            item.allowPathsInFreeSpace = elementData.allowPathsInFreeSpace || false;
            item.bulkSelected = elementData.bulkSelected || false;
            item.generateSelected = 'boolean' === typeof elementData.generateSelected
                ? elementData.generateSelected
                : item.bulkSelected;
            item.mapCentered = SharedUtils.toNumber(elementData.mapCentered, 0);
            elements.push(item);
        }
        return elements;
    }

    resetState()
    {
        this.app.selectedTileset = null;
        this.app.selectedElement = null;
        this.app.selectedSpot = null;
        this.app.refs = {};
        this.app.zoomLevels = {};
        this.app.imageCache = {};
        this.globalElementIndex = 0;
    }

    build(response)
    {
        this.app.state = [];
        this.resetState();
        let container = this.app.getElement('.tilesets-container');
        container.textContent = '';
        this.append(response);
    }

    append(response)
    {
        this.app.sessionId = response.sessionId;
        this.app.showAiControls = response.showAiControls || false;
        this.app.activeProviders = response.activeProviders || [];
        let startIndex = this.app.state.length;
        let container = this.app.getElement('.tilesets-container');
        let template = this.app.getElement('.tileset-container-template');
        for(let i = 0; i < response.tilesets.length; i++){
            this.buildTileset(response.tilesets[i], startIndex + i, template, container, response.sessionId);
        }
        this.app.updatePaletteStyles();
        this.app.generator.updateGenerateButtonState();
    }

    buildTilesetExtras(tilesetData, elements)
    {
        return {
            bgColor: tilesetData.bgColor || null,
            filteredTiles: tilesetData.filteredTiles || [],
            originalTileWidth: tilesetData.originalTileWidth || tilesetData.tileWidth,
            originalTileHeight: tilesetData.originalTileHeight || tilesetData.tileHeight,
            resizeOption: tilesetData.resizeOption || 0,
            generatorType: tilesetData.generatorType || SharedUtils.DEFAULT_GENERATOR_TYPE,
            associationsProperties: tilesetData.associationsProperties || null,
            tileOptions: tilesetData.tileOptions || SharedUtils.buildDefaultTileOptions(),
            tileAnimations: TilesetAnimationsNormalizer.normalizeAnimations(tilesetData.tileAnimations),
            animationsDefaultDuration: TilesetAnimationsNormalizer.resolveDefaultDuration(tilesetData),
            skipTileAnimations: Boolean(tilesetData.skipTileAnimations),
            spots: this.applyGenerateSelectedDefaults(tilesetData.spots || []),
            legendSort: this.normalizeLegendSort(tilesetData.legendSort),
            legendVisibility: this.normalizeLegendVisibility(tilesetData.legendVisibility),
            collapsed: Boolean(tilesetData.collapsed),
            elements
        };
    }

    normalizeLegendSort(legendSort)
    {
        if(!legendSort || !legendSort.by){
            return {by: 'name', ascending: true};
        }
        return {by: legendSort.by, ascending: false !== legendSort.ascending};
    }

    normalizeLegendVisibility(legendVisibility)
    {
        if(!legendVisibility){
            return {showElements: true, showClusters: true, showSpots: true};
        }
        return {
            showElements: false !== legendVisibility.showElements,
            showClusters: false !== legendVisibility.showClusters,
            showSpots: false !== legendVisibility.showSpots
        };
    }

    applyGenerateSelectedDefaults(spots)
    {
        for(let spot of spots){
            if('boolean' !== typeof spot.generateSelected){
                spot.generateSelected = spot.bulkSelected || false;
            }
        }
        return spots;
    }

    buildTileset(tilesetData, i, template, container, sessionId)
    {
        let elements = this.buildElementsList(tilesetData.elements, this.globalElementIndex);
        this.globalElementIndex += elements.length;
        let entry = Object.assign({ sessionId }, this.buildTilesetExtras(tilesetData, elements));
        SharedUtils.copyTilesetFields(entry, tilesetData);
        entry.imageUrl = this.remapImageUrl(tilesetData.imageUrl, sessionId);
        this.app.state.push(entry);
        let tilesetFragment = template.content.cloneNode(true);
        let rowEl = tilesetFragment.querySelector('.tileset-row');
        rowEl.dataset.tilesetIndex = i;
        tilesetFragment.querySelector('.tileset-title').textContent = tilesetData.filename;
        tilesetFragment.querySelector('.tileset-map-name').value = tilesetData.mapName
            || SharedUtils.filenameToMapName(tilesetData.filename);
        tilesetFragment.querySelector('.tileset-map-title').value = tilesetData.mapTitle
            || SharedUtils.filenameToMapTitle(tilesetData.filename);
        let genType = tilesetData.generatorType ? tilesetData.generatorType : 'elements-composite-loader';
        this.appendFragmentAndBindRow(i, tilesetFragment, container, genType, tilesetData.associationsProperties);
    }

    prepareSessionData(data)
    {
        if('undefined' === typeof this.app.cachedShowAiControls){
            let container = this.app.getElement('.tileset-analyzer');
            this.app.cachedShowAiControls = '1' === container.dataset.showAiControls;
            let providers = container.dataset.activeProviders;
            this.app.cachedActiveProviders = providers ? providers.split(',') : [];
        }
        data.showAiControls = this.app.cachedShowAiControls;
        data.activeProviders = this.app.cachedActiveProviders;
    }

    loadFromSession(data)
    {
        this.prepareSessionData(data);
        if(data.globalTileOptions){
            this.app.globalTileOptions = data.globalTileOptions;
            if(this.app.tileOptionsBinder){
                this.app.tileOptionsBinder.apply.applyToRow(-1, null);
            }
        }
        this.build(data);
        this.app.showReviewSection();
    }

    appendFromSession(data)
    {
        this.prepareSessionData(data);
        let existingFilenames = new Set(this.app.state.map(ts => ts.filename));
        let newTilesets = data.tilesets.filter(ts => !existingFilenames.has(ts.filename));
        if(!newTilesets.length){
            return;
        }
        let savedSessionId = this.app.sessionId;
        data.tilesets = newTilesets;
        if(!this.app.state.length){
            this.build(data);
            this.app.showReviewSection();
            return;
        }
        this.append(data);
        this.app.sessionId = savedSessionId;
    }

    appendOrReplace(response, overrideFilenames)
    {
        this.app.sessionId = response.sessionId;
        this.app.showAiControls = response.showAiControls || false;
        this.app.activeProviders = response.activeProviders || [];
        let container = this.app.getElement('.tilesets-container');
        let template = this.app.getElement('.tileset-container-template');
        for(let tilesetData of response.tilesets){
            let existingIndex = overrideFilenames.has(tilesetData.filename)
                ? this.app.findTilesetIndexByFilename(tilesetData.filename)
                : -1;
            if(-1 === existingIndex){
                this.buildTileset(tilesetData, this.app.state.length, template, container, response.sessionId);
                continue;
            }
            this.replaceFullTileset(existingIndex, tilesetData, response.sessionId);
        }
        this.app.updatePaletteStyles();
        this.app.generator.updateGenerateButtonState();
    }

    replaceFullTileset(existingIndex, tilesetData, sessionId)
    {
        let globalOffset = this.app.getGlobalOffset(existingIndex);
        let elements = this.buildElementsList(tilesetData.elements, globalOffset);
        let existing = this.app.state[existingIndex];
        existing.sessionId = sessionId;
        SharedUtils.copyTilesetFields(existing, tilesetData);
        existing.imageUrl = this.remapImageUrl(tilesetData.imageUrl, sessionId);
        Object.assign(existing, this.buildTilesetExtras(tilesetData, elements));
        delete this.app.imageCache[existingIndex];
        let existingRefs = this.app.refs[existingIndex];
        let existingRow = existingRefs ? existingRefs.row : null;
        if(existingRow){
            this.app.strategyEditor.applyToRow(
                existingRow,
                existing.generatorType,
                existing.associationsProperties
            );
            this.app.animationsBinder.apply.applyToRow(existingIndex, existingRow);
        }
        this.app.refresh(existingIndex);
    }

    collectMapMeta()
    {
        let mapMeta = [];
        for(let i = 0; i < this.app.state.length; i++){
            let refs = this.app.refs[i];
            let row = refs ? refs.row : null;
            mapMeta.push({
                mapName: row ? row.querySelector('.tileset-map-name').value : '',
                mapTitle: row ? row.querySelector('.tileset-map-title').value : ''
            });
        }
        return mapMeta;
    }

    rebuildAllRows(mapMeta)
    {
        let container = this.app.getElement('.tilesets-container');
        container.textContent = '';
        let template = this.app.getElement('.tileset-container-template');
        for(let i = 0; i < this.app.state.length; i++){
            this.rebuildTilesetRow(i, template, container);
            let row = container.querySelector('[data-tileset-index="'+i+'"]');
            if(!row || !mapMeta[i]){
                continue;
            }
            row.querySelector('.tileset-map-name').value = mapMeta[i].mapName;
            row.querySelector('.tileset-map-title').value = mapMeta[i].mapTitle;
        }
    }

    removeTileset(i)
    {
        let mapMeta = this.collectMapMeta();
        mapMeta.splice(i, 1);
        this.app.state.splice(i, 1);
        this.resetState();
        this.rebuildAllRows(mapMeta);
        this.app.updatePaletteStyles();
        this.app.generator.updateGenerateButtonState();
        if(!this.app.state.length){
            this.app.hideReviewSection();
        }
    }

    appendFragmentAndBindRow(i, tilesetFragment, container, generatorType, assocProps)
    {
        container.appendChild(tilesetFragment);
        let row = container.querySelector('[data-tileset-index="'+i+'"]');
        this.rowBinder.bind(row, i);
        this.app.generator.bindTileset(row, i);
        this.app.merger.bindTileset(row, i);
        this.app.strategyEditor.applyToRow(row, generatorType, assocProps);
    }

    rebuildTilesetRow(i, template, container)
    {
        let tilesetData = this.app.state[i];
        let globalOffset = this.app.getGlobalOffset(i);
        for(let elementIndex = 0; elementIndex < tilesetData.elements.length; elementIndex++){
            tilesetData.elements[elementIndex].colorIndex = globalOffset + elementIndex;
            this.globalElementIndex++;
        }
        let tilesetFragment = template.content.cloneNode(true);
        tilesetFragment.querySelector('.tileset-row').dataset.tilesetIndex = i;
        tilesetFragment.querySelector('.tileset-title').textContent = tilesetData.filename;
        let genType = tilesetData.generatorType ? tilesetData.generatorType : SharedUtils.DEFAULT_GENERATOR_TYPE;
        this.appendFragmentAndBindRow(i, tilesetFragment, container, genType, tilesetData.associationsProperties);
    }
}
window.TilesetStateBuilder = TilesetStateBuilder;
