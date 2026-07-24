export function getMealSearchSortOptions(tab = 'all') {
    if (tab === 'all') {
        return [
            { id: 'recentlyUsed', label: 'Недавно употребляемые' },
            { id: 'mostUsed', label: 'Наиболее употребляемые' }
        ];
    }
    if (tab === 'products' || tab === 'recipes') {
        return [
            { id: 'new', label: 'Новые' },
            { id: 'popular', label: 'Популярные' },
            { id: 'az', label: 'По алфавиту А–Я' },
            { id: 'za', label: 'По алфавиту Я–А' }
        ];
    }
    return [];
}

function compareUsage(left, right, titleKey) {
    const countDifference = Number(right.usageCount || 0) - Number(left.usageCount || 0);
    if (countDifference !== 0) return countDifference;
    const recentDifference = Number(right.lastUsedAt || 0) - Number(left.lastUsedAt || 0);
    if (recentDifference !== 0) return recentDifference;
    return String(left[titleKey] || '').localeCompare(String(right[titleKey] || ''), 'ru');
}

function sortSearchItems(items, { tab = 'all', sort = 'new', titleKey = 'name' } = {}) {
    const list = [...items];
    if (tab === 'all') {
        if (sort === 'mostUsed') {
            return list.sort((left, right) => compareUsage(left, right, titleKey));
        }
        return list.sort((left, right) => {
            const recentDifference = Number(right.lastUsedAt || 0) - Number(left.lastUsedAt || 0);
            if (recentDifference !== 0) return recentDifference;
            const createdDifference = Number(right.createdAt || 0) - Number(left.createdAt || 0);
            if (createdDifference !== 0) return createdDifference;
            return String(left[titleKey] || '').localeCompare(String(right[titleKey] || ''), 'ru');
        });
    }
    if (sort === 'popular') {
        return list.sort((left, right) => compareUsage(left, right, titleKey));
    }
    if (sort === 'az') {
        return list.sort((left, right) =>
            String(left[titleKey] || '').localeCompare(String(right[titleKey] || ''), 'ru')
        );
    }
    if (sort === 'za') {
        return list.sort((left, right) =>
            String(right[titleKey] || '').localeCompare(String(left[titleKey] || ''), 'ru')
        );
    }
    return list.sort((left, right) => {
        const createdDifference = Number(right.createdAt || 0) - Number(left.createdAt || 0);
        if (createdDifference !== 0) return createdDifference;
        return String(left[titleKey] || '').localeCompare(String(right[titleKey] || ''), 'ru');
    });
}

export function sortMealSearchFoods(foods = [], options = {}) {
    return sortSearchItems(foods, { ...options, titleKey: 'name' });
}

export function sortMealSearchRecipes(recipes = [], options = {}) {
    return sortSearchItems(recipes, { ...options, titleKey: 'title' });
}
