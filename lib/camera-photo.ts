/**
 * A photo just taken, under a name that says so: phones call every one of
 * them "image.jpg", or a long number (LATER_CHANGES_PLAN.md §7.77, PR 3).
 * `named` is "Photo {date}" in the page's language. The digits are 0 to 9
 * and the time has no colon, which some devices don't take in a file's name.
 */
export function cameraPhoto(file: File, named: string, now: Date): File {
    const two = (n: number) => String(n).padStart(2, '0')
    const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
    const time = `${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}`
    // Its kind is its type's, where its name doesn't end in one.
    const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1] ?? (file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg')
    return new File([file], `${named.replace('{date}', `${day} ${time}`)}.${ext.toLowerCase()}`, { type: file.type, lastModified: file.lastModified })
}
