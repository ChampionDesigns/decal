export async function fitStage(page) {
    return page.evalFn(() => import('/src/lib/app-fit.js').then(({ computeFit, applyFit }) => {
        const fit = applyFit(document, computeFit({ width: innerWidth, height: innerHeight }));
        const stage = document.getElementById('stage');
        stage.style.zoom = String(fit.scale);
        stage.style.inlineSize = `${fit.designWidth}px`;
        stage.style.blockSize = `${fit.designHeight}px`;
        return fit;
    }));
}
