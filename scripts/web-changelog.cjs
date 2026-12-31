function webChangelog(entries) {
  const mentionsYandex = text => /яндекс|yandex/i.test(text || '');
  return entries.map(entry => {
    const sections = (entry.sections || []).filter(section => !mentionsYandex(section.title))
      .map(section => ({ ...section, items: (section.items || []).filter(item => !mentionsYandex(item)) }))
      .filter(section => section.items.length);
    if (!sections.length) sections.push({ title: 'Обновление', items: ['Обновление веб-версии.'] });
    return { ...entry, sections };
  });
}
module.exports = { webChangelog };
